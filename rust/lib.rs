//! Unified execution: the finalized Nearfind scorer, exact field policies,
//! Boolean membership, positive evidence ranking, and final sort share memory.
//! The JS bridge owns syntax/Unicode normalization and query cost preparation.
mod nearfind;
use std::slice;
use std::mem::size_of;

const CATALOG_MAGIC:u32=0x55464332;
const QUERY_MAGIC:u32=0x55465131;

struct Reader<'a>{bytes:&'a[u8],at:usize}
impl<'a> Reader<'a>{
    fn new(bytes:&'a[u8])->Self{Self{bytes,at:0}}
    fn bytes(&mut self,n:usize)->Result<&'a[u8],()>{let end=self.at.checked_add(n).ok_or(())?;let value=self.bytes.get(self.at..end).ok_or(())?;self.at=end;Ok(value)}
    fn u32(&mut self)->Result<u32,()>{Ok(u32::from_le_bytes(self.bytes(4)?.try_into().map_err(|_|())?))}
    fn f64(&mut self)->Result<f64,()>{Ok(f64::from_le_bytes(self.bytes(8)?.try_into().map_err(|_|())?))}
    fn words(&mut self,n:usize)->Result<Vec<u32>,()>{if n>(self.bytes.len()-self.at)/4{return Err(());} (0..n).map(|_|self.u32()).collect()}
    fn units(&mut self)->Result<Vec<u16>,()>{let n=self.u32()? as usize;let b=self.bytes(n.checked_mul(2).ok_or(())?)?;Ok(b.chunks_exact(2).map(|x|u16::from_le_bytes([x[0],x[1]])).collect())}
    fn end(&self)->Result<(),()>{if self.at==self.bytes.len(){Ok(())}else{Err(())}}
}

// A field's case policy is fixed for the snapshot, so only its selected UTF-16
// representation is needed for exact/logical matching. Typed fuzzy identity
// safeguards remain in the separate Nearfind query preparation data.
struct ExactValue{row:usize,typo:bool,whole:bool,sensitive:bool,text:Vec<u16>}
#[repr(C)]
#[derive(Clone,Copy)]
pub struct ResultRow{score:f64,index:u32,pad:u32}

pub struct Unified{
    near:*mut nearfind::Engine,rows:usize,values:Vec<ExactValue>,fuzzy_rows:Vec<u32>,
    fuzzy_eligible:Vec<u8>,scores:Vec<f64>,states:Vec<Evidence>,results:Vec<ResultRow>,
    last_leaf_count:usize,has_exact_values:bool,
}
impl Drop for Unified{fn drop(&mut self){unsafe{nearfind::destroy_engine(self.near);}}}
impl Unified{
    fn parse(near:*mut nearfind::Engine,bytes:&[u8])->Result<Self,()>{
        let mut r=Reader::new(bytes);if r.u32()?!=CATALOG_MAGIC{return Err(());}
        let rows=r.u32()? as usize;let count=r.u32()? as usize;let fuzzy=r.u32()? as usize;
        let fuzzy_rows=r.words(fuzzy)?;if fuzzy_rows.iter().any(|row|*row as usize>=rows){return Err(());}
        if count>(bytes.len()-r.at)/12{return Err(());}
        let mut values=Vec::with_capacity(count);
        for _ in 0..count{
            let row=r.u32()? as usize;let flags=r.u32()?;if row>=rows||flags>7{return Err(());}
            let text=r.units()?;
            values.push(ExactValue{row,typo:flags&1!=0,whole:flags&2!=0,sensitive:flags&4!=0,text});
        }
        r.end()?;let has_exact_values=values.iter().any(|value|!value.typo);
        Ok(Self{near,rows,values,fuzzy_rows,fuzzy_eligible:vec![1;fuzzy],scores:Vec::new(),states:Vec::new(),results:Vec::new(),last_leaf_count:0,has_exact_values})
    }
    fn data_capacity(&self)->usize{
        size_of::<Self>()+self.fuzzy_rows.capacity()*4+self.values.capacity()*size_of::<ExactValue>()
            +self.values.iter().map(|v|v.text.capacity()*2).sum::<usize>()
    }
    fn workspace_capacity(&self)->usize{self.fuzzy_eligible.capacity()+self.scores.capacity()*8+self.states.capacity()*size_of::<Evidence>()+self.results.capacity()*size_of::<ResultRow>()}
}

struct Literal{units:Vec<u16>,shifts:Box<[u16;256]>}
impl Literal{
    fn new(units:Vec<u16>)->Self{let n=units.len();let mut shifts=Box::new([n.min(u16::MAX as usize) as u16;256]);for(i,c)in units.iter().enumerate().take(n.saturating_sub(1)){let slot=&mut shifts[*c as usize&255];*slot=(*slot).min((n-1-i).min(u16::MAX as usize) as u16);}Self{units,shifts}}
    #[inline]
    fn matches(&self,text:&[u16],whole:bool)->bool{
        let needle=&self.units;let n=needle.len();if whole{return needle==text;}if n==0{return true;}if n>text.len(){return false;}if n<=3{return text.windows(n).any(|p|p==needle);}
        let last=n-1;let mut at=0;while at<=text.len()-n{let tail=text[at+last];if tail==needle[last]&&text[at]==needle[0]&&text[at..at+n]==needle[..]{return true;}at+=self.shifts[tail as usize&255] as usize;}false
    }
}
struct Nfa{chars:Vec<i32>,starts:Vec<u32>,offsets:Vec<u32>,next:Vec<u32>,accept:u32,min_length:usize,anchors:Vec<Literal>,seen:Vec<u32>,generation:u32,active:Vec<u32>,next_active:Vec<u32>}
impl Nfa{
    fn parse(r:&mut Reader<'_>)->Result<Self,()>{
        let count=r.u32()? as usize;let accept=r.u32()?;let min_length=r.u32()? as usize;let start_count=r.u32()? as usize;let anchor_count=r.u32()? as usize;
        if count==0||count>32768||accept as usize>=count||anchor_count>2{return Err(());}
        let chars=r.words(count)?.into_iter().map(|v|v as i32).collect::<Vec<_>>();let starts=r.words(start_count)?;let offsets=r.words(count+1)?;let next=r.words(*offsets.last().ok_or(())? as usize)?;
        if chars.iter().any(|c|*c< -1||*c>65535)||offsets[0]!=0||offsets.windows(2).any(|w|w[0]>w[1])||starts.iter().chain(next.iter()).any(|v|*v as usize>=count){return Err(());}
        let mut anchors=Vec::new();for _ in 0..anchor_count{anchors.push(Literal::new(r.units()?));}
        Ok(Self{chars,starts,offsets,next,accept,min_length,anchors,seen:vec![0;count],generation:0,active:Vec::with_capacity(count),next_active:Vec::with_capacity(count)})
    }
    fn generation(&mut self){self.generation=self.generation.wrapping_add(1);if self.generation==0{self.seen.fill(0);self.generation=1;}}
    fn matches(&mut self,text:&[u16],whole:bool)->bool{
        if text.len()<self.min_length{return false;}for a in &self.anchors{if !a.matches(text,false){return false;}}
        if self.starts.contains(&self.accept)&&(!whole||text.is_empty()){return true;}
        self.active.clear();
        for (pos,unit) in text.iter().enumerate(){
            self.generation();for state in &self.active{self.seen[*state as usize]=self.generation;}
            if !whole||pos==0{for state in &self.starts{let slot=&mut self.seen[*state as usize];if *slot!=self.generation{*slot=self.generation;self.active.push(*state);}}}
            self.next_active.clear();self.generation();
            for state in &self.active{let at=*state as usize;if self.chars[at]!=*unit as i32{continue;}for next in &self.next[self.offsets[at] as usize..self.offsets[at+1] as usize]{if *next==self.accept&&(!whole||pos+1==text.len()){return true;}let slot=&mut self.seen[*next as usize];if *slot!=self.generation{*slot=self.generation;self.next_active.push(*next);}}}
            std::mem::swap(&mut self.active,&mut self.next_active);if whole&&self.active.is_empty(){return false;}
        }false
    }
}

enum ExactNeedle{Literal{raw:Literal,normal:Literal},Alternatives{raw:Vec<Literal>,normal:Vec<Literal>},Pattern{raw:Nfa,normal:Nfa}}
impl ExactNeedle{fn matches(&mut self,value:&ExactValue)->bool{let text=&value.text;match self{Self::Literal{raw,normal}=>if value.sensitive{raw}else{normal}.matches(text,value.whole),Self::Alternatives{raw,normal}=>if value.sensitive{raw}else{normal}.iter().any(|p|p.matches(text,value.whole)),Self::Pattern{raw,normal}=>if value.sensitive{raw}else{normal}.matches(text,value.whole)}}}

// In WebAssembly an ABI offset is an address. Native execution resolves the
// same packet offsets inside a checked, aligned arena owned by the Python bridge.
unsafe fn resolve<T>(base:*const u8,offset:u32)->*const T {
    if base.is_null() || offset == 0 { offset as *const T }
    else { base.add(offset as usize).cast() }
}

struct NativeQuery{chars:u32,edits:u32,pairs:u32,substitutions:u32,routes:u32,length:usize,scale:f64,components:u32,component_scales:u32,component_whole:u32,component_count:usize,reorders:u32,reorders_length:usize,identity_floors:u32,gate:i32,competition:f64,global_weight:f64,global_allowance:f64,component_evidence:f64,lexical:u32}
impl NativeQuery{
    fn parse(r:&mut Reader<'_>)->Result<Self,()>{Ok(Self{chars:r.u32()?,edits:r.u32()?,pairs:r.u32()?,substitutions:r.u32()?,routes:r.u32()?,length:r.u32()? as usize,scale:r.f64()?,components:r.u32()?,component_scales:r.u32()?,component_whole:r.u32()?,component_count:r.u32()? as usize,reorders:r.u32()?,reorders_length:r.u32()? as usize,identity_floors:r.u32()?,gate:r.u32()? as i32,competition:r.f64()?,global_weight:r.f64()?,global_allowance:r.f64()?,component_evidence:r.f64()?,lexical:r.u32()?})}
    unsafe fn search(&self,engine:*mut nearfind::Engine,threshold:f64,prune:bool,smart:bool,eligible:&[u8],base:*const u8){
        nearfind::search(engine,resolve::<u32>(base,self.chars),resolve::<f64>(base,self.edits),resolve::<u32>(base,self.pairs),resolve::<f64>(base,self.substitutions),resolve::<f64>(base,self.routes),self.length,self.scale,threshold,smart as u32,prune as u32,resolve::<u32>(base,self.components),resolve::<f64>(base,self.component_scales),resolve::<u8>(base,self.component_whole),self.component_count,resolve::<u32>(base,self.reorders),self.reorders_length,resolve::<f64>(base,self.identity_floors),eligible.as_ptr(),(!eligible.is_empty()) as u32,self.competition,self.gate,self.global_weight,self.global_allowance,self.component_evidence,self.lexical);
    }
}
struct Leaf{needle:ExactNeedle,native:Option<NativeQuery>}
#[derive(Clone,Copy)]
struct PlanNode{op:u32,a:usize,b:usize}
struct Plan{logical:bool,threshold:f64,prune:bool,smart:bool,leaves:Vec<Leaf>,nodes:Vec<PlanNode>,root:usize,eligible:Vec<u8>}
impl Plan{
    fn parse(bytes:&[u8],rows:usize)->Result<Self,()>{
        let mut r=Reader::new(bytes);if r.u32()?!=QUERY_MAGIC{return Err(());}
        let mode=r.u32()?;if mode>2{return Err(());}let logical=mode==1;let threshold=r.f64()?;if !threshold.is_finite()||threshold<0.0||threshold>1.0{return Err(());}
        let prune=r.u32()?!=0;let smart=r.u32()?!=0;let leaf_count=r.u32()? as usize;let node_count=r.u32()? as usize;let root=r.u32()? as usize;let use_eligible=r.u32()?!=0;
        if node_count==0||node_count>16384||root>=node_count||leaf_count>8192{return Err(());}
        let eligible=if use_eligible{r.bytes(rows)?.to_vec()}else{Vec::new()};
        let mut nodes=Vec::with_capacity(node_count);
        for at in 0..node_count{let op=r.u32()?;let a=r.u32()? as usize;let b=r.u32()? as usize;let valid=match op{0|1=>true,2|3=>a<leaf_count,4|5=>a<at&&b<at,_=>false};if !valid{return Err(());}nodes.push(PlanNode{op,a,b});}
        let mut leaves=Vec::with_capacity(leaf_count);
        for _ in 0..leaf_count{
            let kind=r.u32()?;
            let needle=match kind{0=>ExactNeedle::Literal{raw:Literal::new(r.units()?),normal:Literal::new(r.units()?)},1 if logical=>ExactNeedle::Pattern{raw:Nfa::parse(&mut r)?,normal:Nfa::parse(&mut r)?},2 if logical=>{let count=r.u32()? as usize;if count>4096{return Err(());}let mut raw=Vec::with_capacity(count);let mut normal=Vec::with_capacity(count);for _ in 0..count{raw.push(Literal::new(r.units()?));normal.push(Literal::new(r.units()?));}ExactNeedle::Alternatives{raw,normal}},_=>return Err(())};
            let native=if r.u32()?!=0{if logical||kind!=0{return Err(());}Some(NativeQuery::parse(&mut r)?)}else{None};leaves.push(Leaf{needle,native});
        }
        r.end()?;Ok(Self{logical,threshold,prune,smart,leaves,nodes,root,eligible})
    }
}

#[derive(Clone,Copy)]
struct Evidence{positive:f64,neutral:bool}
impl Evidence{
    const NONE:Self=Self{positive:f64::NEG_INFINITY,neutral:false};
    const NEUTRAL:Self=Self{positive:f64::NEG_INFINITY,neutral:true};
    fn yes(&self)->bool{self.neutral||self.positive.is_finite()}
    fn or(self,b:Self)->Self{Self{positive:self.positive.max(b.positive),neutral:self.neutral||b.neutral}}
    fn and(self,b:Self)->Self{
        let mut positive=f64::NEG_INFINITY;
        if self.positive.is_finite()&&b.positive.is_finite(){positive=self.positive.min(b.positive);}
        if self.neutral{positive=positive.max(b.positive);}if b.neutral{positive=positive.max(self.positive);}
        Self{positive,neutral:self.neutral&&b.neutral}
    }
}

#[no_mangle]pub extern "C" fn unified_abi_version()->u32{2}
#[no_mangle]pub unsafe extern "C" fn unified_create(near:*mut nearfind::Engine,bytes:*const u8,length:usize)->*mut Unified{
    if near.is_null()||bytes.is_null(){return std::ptr::null_mut();}
    match Unified::parse(near,slice::from_raw_parts(bytes,length)){Ok(value)=>{(*near).sort_results=false;Box::into_raw(Box::new(value))},Err(())=>std::ptr::null_mut()}
}
#[no_mangle]pub unsafe extern "C" fn unified_destroy(pointer:*mut Unified){if !pointer.is_null(){drop(Box::from_raw(pointer));}}
#[no_mangle]pub unsafe extern "C" fn unified_search(pointer:*mut Unified,bytes:*const u8,length:usize)->i32{
    search_in_arena(pointer,bytes,length,std::ptr::null())
}
unsafe fn search_in_arena(pointer:*mut Unified,bytes:*const u8,length:usize,base:*const u8)->i32{
    let e=&mut *pointer;let mut plan=match Plan::parse(slice::from_raw_parts(bytes,length),e.rows){Ok(plan)=>plan,Err(())=>return -1};
    let total=match e.rows.checked_mul(plan.leaves.len()){Some(n)=>n,None=>return -2};
    // This protects browser memory for pathological expression/catalog pairs.
    // It is a query workspace limit, never a result count limit.
    if total>32*1024*1024{return -2;}
    e.last_leaf_count=plan.leaves.len();e.scores.resize(total,f64::NEG_INFINITY);e.scores.fill(f64::NEG_INFINITY);e.results.clear();
    if !plan.eligible.is_empty(){for (at,row) in e.fuzzy_rows.iter().enumerate(){e.fuzzy_eligible[at]=plan.eligible[*row as usize];}}
    for (leaf_index,leaf) in plan.leaves.iter_mut().enumerate(){
        let scores=&mut e.scores[leaf_index*e.rows..(leaf_index+1)*e.rows];
        if let Some(native)=&leaf.native{
            let eligible=if plan.eligible.is_empty(){&[][..]}else{&e.fuzzy_eligible[..]};
            native.search(e.near,plan.threshold,plan.prune,plan.smart,eligible,base);
            for m in &(*e.near).results{let row=e.fuzzy_rows[m.index as usize] as usize;scores[row]=scores[row].max(m.score);}
        }
        if plan.logical||(plan.threshold<1.0&&e.has_exact_values){
            for value in &e.values{
                if (!plan.logical&&value.typo)||(!plan.eligible.is_empty()&&plan.eligible[value.row]==0)||scores[value.row]==1.0{continue;}
                if leaf.needle.matches(value){scores[value.row]=1.0;}
            }
        }
    }
    e.states.resize(plan.nodes.len(),Evidence::NONE);
    for row in 0..e.rows{
        if !plan.eligible.is_empty()&&plan.eligible[row]==0{continue;}
        for (at,node) in plan.nodes.iter().enumerate(){
            e.states[at]=match node.op{
                0=>Evidence::NEUTRAL,1=>Evidence::NONE,
                2=>{let score=e.scores[node.a*e.rows+row];if score.is_finite(){if plan.logical{Evidence::NEUTRAL}else{Evidence{positive:score,neutral:false}}}else{Evidence::NONE}},
                3=>if !e.scores[node.a*e.rows+row].is_finite(){Evidence::NEUTRAL}else{Evidence::NONE},
                4=>e.states[node.a].and(e.states[node.b]),5=>e.states[node.a].or(e.states[node.b]),_=>Evidence::NONE,
            };
        }
        let evidence=e.states[plan.root];if evidence.yes(){e.results.push(ResultRow{score:if evidence.positive.is_finite(){evidence.positive}else{f64::NAN},index:row as u32,pad:0});}
    }
    if !plan.logical{e.results.sort_unstable_by(|a,b|match (a.score.is_nan(),b.score.is_nan()){(true,true)=>a.index.cmp(&b.index),(true,false)=>std::cmp::Ordering::Greater,(false,true)=>std::cmp::Ordering::Less,(false,false)=>b.score.total_cmp(&a.score).then(a.index.cmp(&b.index))});}
    e.results.len() as i32
}
#[no_mangle]pub unsafe extern "C" fn unified_results_ptr(pointer:*const Unified)->*const ResultRow{(*pointer).results.as_ptr()}
#[no_mangle]pub unsafe extern "C" fn unified_data_bytes(pointer:*const Unified)->usize{(*pointer).data_capacity()}
#[no_mangle]pub unsafe extern "C" fn unified_workspace_bytes(pointer:*const Unified)->usize{(*pointer).workspace_capacity()}

#[cfg(test)]mod tests{
    use super::*;
    #[test]fn neutral_branch_retains_positive_distributivity(){let a=Evidence{positive:0.6,neutral:false};let b=Evidence::NEUTRAL;let c=Evidence{positive:0.9,neutral:false};let left=a.or(b).and(c);let right=a.and(c).or(b.and(c));assert_eq!(left.positive,0.9);assert_eq!(left.positive,right.positive);}
}

#[cfg(feature = "python")]
pub mod python;
