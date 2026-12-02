//! Nearfind 0.5.1 (unified orchestration preserves the finalized scoring). Shared JS preparation supplies normalized symbol IDs,
//! query cost tables and exact-mode route costs. Rust owns scan/trie traversal,
//! weighted alignment, route merging, scoring, filtering and sorting.
use std::alloc::{alloc_zeroed,dealloc,Layout};
use std::slice;
const TRANSPOSE:f64=0.55;
const MULTIGRAPH:f64=0.38;
const WORD_START:f64=0.18;
const SUFFIX:f64=0.12;
#[repr(C)]
#[derive(Clone,Copy)]
pub struct Match { pub score:f64,pub cost:f64,pub index:u32,pub pad:u32 }
#[repr(C)]
#[derive(Clone,Copy,Default)]
pub struct Node {
    symbol:u32,parent:u32,depth:u32,child:i32,sibling:i32,terminal:i32,
    edit:f64,boundary:u32,future:u32
}
pub struct Engine {
    flat:Vec<u32>,offsets:Vec<u32>,characters:Vec<u32>,edits:Vec<f64>,
    boundaries:Vec<u8>,identifiers:Vec<u8>,nodes:Vec<Node>,item_next:Vec<i32>,
    max_length:usize,capacity:usize,columns:Vec<f64>,costs:Vec<f64>,
    minima:Vec<f64>,partials:Vec<f64>,pub results:Vec<Match>,pub sort_results:bool,
    active:Vec<u8>,active_nodes:Vec<u8>,item_nodes:Vec<u32>,gated:bool,
    component_flat:Vec<u32>,component_offsets:Vec<u32>,component_count:usize,
    item_component_offsets:Vec<u32>,item_components:Vec<u32>,item_joined:Vec<u32>,component_max_lengths:Vec<u32>,
    component_edits:Vec<f64>,component_pairs:Vec<u32>,local_rows:Vec<f64>,local_cache:Vec<f64>,local_cache_keys:Vec<(Vec<u32>,u8)>,
    cache_tokens:Vec<u32>,cached_component_count:usize,
    component_lexical:Vec<u8>,lexical_cache:Vec<f64>,lexical_cache_key:Vec<u32>,intrinsics:Vec<f64>,
}
struct Query<'a> {
    characters:&'a [u32],edits:&'a [f64],pairs:&'a [u32],
    substitutions:&'a [f64],routes:&'a [f64],identity_floors:&'a [f64],eligible:&'a [u8],scale:f64,
    components:&'a [u32],component_scales:&'a [f64],component_whole:&'a [u8],reorders:&'a [u32]
}
impl Query<'_>{
    // ABI 6 permits an omitted all-Infinity route array and all-zero identity
    // floor array. Nonempty slices still have exactly one entry per value.
    #[inline(always)]fn route(&self,index:usize)->f64{if self.routes.is_empty(){f64::INFINITY}else{self.routes[index]}}
    #[inline(always)]fn identity_floor(&self,index:usize)->f64{if self.identity_floors.is_empty(){0.0}else{self.identity_floors[index]}}
}
#[inline(always)]
fn multigraph(a:u32,b:u32)->u32 {
    if a==114&&b==110 {109} else if a==118&&b==118 {119} else if a==99&&b==108 {100}
    else if a==97&&b==101 {230} else if a==111&&b==101 {339}
    else if a==115&&b==115 {223} else if a==116&&b==104 {254} else {0}
}
// All pointer ranges are allocated to query_length+1 or more in ensure_columns.
// Parent/current/grandparent columns are disjoint. Removing repeated dynamic
// vector indexing here is deliberate; the ABI adapter is the trusted boundary.
#[inline(always)]
fn cost_min(a:f64,b:f64)->f64 { if a < b { a } else { b } }
#[inline(always)]
unsafe fn root_column(column:*mut f64,query:&Query) {
    *column=0.0;
    for i in 1..=query.characters.len() {*column.add(i)=*column.add(i-1)+query.edits[i-1];}
}
#[inline(always)]
unsafe fn fill_column(
    current:*mut f64,parent:*const f64,grandparent:*const f64,query:&Query,
    profile:usize,alphabet:usize,symbol:usize,character:u32,previous:u32,
    edit:f64,boundary:bool,smart:bool
)->f64 {
    let m=query.characters.len();
    *current=*parent+edit;
    if smart&&boundary {*current=cost_min(*current,WORD_START);}
    let mut minimum=*current;
    let mut lookup=profile*m*alphabet+symbol;
    let pair=multigraph(previous,character);
    let chars=query.characters.as_ptr();
    let query_edits=query.edits.as_ptr();
    let pairs=query.pairs.as_ptr();
    let sub=query.substitutions.as_ptr();
    for i in 1..=m {
        let mut value=cost_min(*current.add(i-1)+*query_edits.add(i-1),*parent.add(i)+edit);
        value=cost_min(value,*parent.add(i-1)+*sub.add(lookup));
        if i>1&&!grandparent.is_null()&&*chars.add(i-1)==previous&&*chars.add(i-2)==character {
            value=cost_min(value,*grandparent.add(i-2)+TRANSPOSE);
        }
        if pair!=0&&!grandparent.is_null()&&*chars.add(i-1)==pair {value=cost_min(value,*grandparent.add(i-1)+MULTIGRAPH);}
        if i>1&&*pairs.add(i-1)!=0&&*pairs.add(i-1)==character {value=cost_min(value,*parent.add(i-2)+MULTIGRAPH);}
        *current.add(i)=value;minimum=cost_min(minimum,value);lookup+=alphabet;
    }
    minimum
}
fn ensure_columns(engine:&mut Engine,m:usize) {
    let required=if engine.nodes.is_empty(){engine.max_length+1}else{m+1};
    if engine.capacity>=required {return;}
    engine.capacity=required.max(engine.capacity*2).max(16);
    let count=if engine.nodes.is_empty() {3} else {(engine.max_length+1).max(3)};
    engine.columns.resize(count*engine.capacity,0.0);
}
unsafe fn scan_costs(engine:&mut Engine,query:&Query,smart:bool,prune:bool,max_cost:f64) {
    let m=query.characters.len();let stride=engine.capacity;let rows=engine.columns.as_mut_ptr();let alphabet=engine.characters.len();
    for index in 0..engine.identifiers.len() {
        if (!query.eligible.is_empty()&&query.eligible[index]==0)||(engine.gated&&engine.active[index]==0) {continue;}
        let mut older=rows;let mut previous=rows.add(stride);let mut current=rows.add(stride*2);
        let start=engine.offsets[index] as usize;let n=engine.offsets[index+1] as usize-start;let profile=engine.identifiers[index] as usize;
        *previous=0.0;
        for j in 1..=n {
            *previous.add(j)=*previous.add(j-1)+engine.edits[start+j-1];
            if smart&&engine.boundaries[start+j-1]!=0 {*previous.add(j)=cost_min(*previous.add(j),WORD_START);}
        }
        let mut previous_minimum=0.0;let mut dead=false;
        for i in 1..=m {
            *current=*previous+query.edits[i-1];let mut minimum=*current;let lookup=(profile*m+i-1)*alphabet;
            for j in 1..=n {
                let p=start+j-1;let symbol=engine.flat[p] as usize;let character=engine.characters[symbol];
                let before=if j>1{engine.characters[engine.flat[p-1] as usize]}else{0};
                let pair=multigraph(before,character);
                let mut value=cost_min(*previous.add(j)+query.edits[i-1],*current.add(j-1)+engine.edits[p]);
                value=cost_min(value,*previous.add(j-1)+query.substitutions[lookup+symbol]);
                if i>1&&j>1&&query.characters[i-1]==before&&query.characters[i-2]==character {value=cost_min(value,*older.add(j-2)+TRANSPOSE);}
                if j>1&&pair!=0&&pair==query.characters[i-1] {value=cost_min(value,*previous.add(j-2)+MULTIGRAPH);}
                if i>1&&query.pairs[i-1]!=0&&query.pairs[i-1]==character {value=cost_min(value,*older.add(j-1)+MULTIGRAPH);}
                *current.add(j)=value;minimum=cost_min(minimum,value);
            }
            if prune&&minimum>max_cost&&previous_minimum>max_cost{dead=true;break;}
            previous_minimum=minimum;let spare=older;older=previous;previous=current;current=spare;
        }
        let mut cost=if dead{f64::INFINITY}else{*previous.add(n)};
        if !dead&&smart {for j in 1..n{cost=cost_min(cost,*previous.add(j)+SUFFIX);}}
        engine.costs[index]=cost;
    }
}
unsafe fn trie_costs(engine:&mut Engine,query:&Query,smart:bool,prune:bool,max_cost:f64) {
    let m=query.characters.len();let stride=engine.capacity;let columns=engine.columns.as_mut_ptr();
    for profile in 0..2 {
        root_column(columns,query);engine.minima[0]=0.0;engine.partials[0]=f64::INFINITY;
        let mut terminal=engine.nodes[profile].terminal;
        while terminal>=0 {
            let index=terminal as usize;engine.costs[index]=*columns.add(m);terminal=engine.item_next[index];
        }
        let mut node_index=engine.nodes[profile].child;
        while node_index>=0 {
            if engine.gated&&engine.active_nodes[node_index as usize]==0 {
                while node_index as usize!=profile&&engine.nodes[node_index as usize].sibling<0{node_index=engine.nodes[node_index as usize].parent as i32;}
                node_index=if node_index as usize==profile{-1}else{engine.nodes[node_index as usize].sibling};continue;
            }
            let node=engine.nodes[node_index as usize];let depth=node.depth as usize;
            let symbol=node.symbol as usize;let character=engine.characters[symbol];
            let previous=if depth>1 {engine.characters[engine.nodes[node.parent as usize].symbol as usize]} else {0};
            let parent=columns.add((depth-1)*stride);let current=columns.add(depth*stride);
            let grandparent=if depth>1 {columns.add((depth-2)*stride)} else {std::ptr::null_mut()};
            engine.partials[depth]=if smart {engine.partials[depth-1].min(if depth>1 {*parent.add(m)+SUFFIX} else {f64::INFINITY})} else {f64::INFINITY};
            let minimum=fill_column(current,parent,grandparent,query,profile,engine.characters.len(),
                symbol,character,previous,node.edit,node.boundary!=0,smart);
            engine.minima[depth]=minimum;
            let cost=(*current.add(m)).min(engine.partials[depth]);
            terminal=node.terminal;
            while terminal>=0 {let index=terminal as usize;engine.costs[index]=cost;terminal=engine.item_next[index];}
            let dead=prune&&minimum>max_cost&&engine.minima[depth-1]>max_cost&&(!smart||(node.future==0&&engine.partials[depth]>max_cost));
            if !dead&&node.child>=0 {node_index=node.child;continue;}
            while node_index as usize!=profile&&engine.nodes[node_index as usize].sibling<0 {node_index=engine.nodes[node_index as usize].parent as i32;}
            node_index=if node_index as usize==profile {-1} else {engine.nodes[node_index as usize].sibling};
        }
    }
}
fn token_contains(engine:&Engine,query:&Query,begin:usize,end:usize,token:usize)->bool {
    let start=engine.component_offsets[token] as usize;let stop=engine.component_offsets[token+1] as usize;let length=end-begin;
    if stop-start<length{return false;}
    for p in start..=stop-length {
        let mut same=true;
        for i in 0..length {if query.characters[begin+i]!=engine.characters[engine.component_flat[p+i] as usize]{same=false;break;}}
        if same{return true;}
    }
    false
}
#[inline(always)]
unsafe fn token_distance(engine:&mut Engine,query:&Query,begin:usize,end:usize,token:usize,profile:usize,substring:bool,whole:bool,literal:bool)->f64 {
    if literal&&token_contains(engine,query,begin,end,token){return 0.0;}
    let start=engine.component_offsets[token] as usize;let n=engine.component_offsets[token+1] as usize-start;let m=end-begin;
    let stride=engine.max_length+1;let rows=engine.local_rows.as_mut_ptr();
    let mut older=rows;let mut previous=rows.add(stride);let mut current=rows.add(stride*2);
    *previous=0.0;
    for j in 1..=n{*previous.add(j)=if substring{WORD_START}else{*previous.add(j-1)+engine.component_edits[start+j-1]};}
    for i in 1..=m {
        let qi=begin+i-1;let lookup=(profile*query.characters.len()+qi)*engine.characters.len();
        *current=*previous+query.edits[qi];
        for j in 1..=n {
            let symbol=engine.component_flat[start+j-1] as usize;let character=engine.characters[symbol];
            let before=if j>1{engine.characters[engine.component_flat[start+j-2] as usize]}else{0};let pair=engine.component_pairs[start+j-1];
            let mut value=cost_min(*previous.add(j)+query.edits[qi],*current.add(j-1)+engine.component_edits[start+j-1]);
            value=cost_min(value,*previous.add(j-1)+query.substitutions[lookup+symbol]);
            if i>1&&j>1&&query.characters[qi]==before&&query.characters[qi-1]==character{value=cost_min(value,*older.add(j-2)+TRANSPOSE);}
            if j>1&&pair!=0&&pair==query.characters[qi]{value=cost_min(value,*previous.add(j-2)+MULTIGRAPH);}
            if i>1&&query.pairs[qi]!=0&&query.pairs[qi]==character{value=cost_min(value,*older.add(j-1)+MULTIGRAPH);}
            *current.add(j)=value;
        }
        let spare=older;older=previous;previous=current;current=spare;
    }
    let mut best=*previous.add(n);
    if !whole{for j in 1..n{best=cost_min(best,*previous.add(j)+SUFFIX);}}
    best
}
unsafe fn component_distance(engine:&mut Engine,query:&Query,index:usize,q:usize)->f64 {
        let profile=engine.identifiers[index] as usize;
        let begin=query.components[q*2] as usize;let end=query.components[q*2+1] as usize;let length=end-begin;
        let mut best=f64::INFINITY;
        for p in engine.item_component_offsets[index] as usize..engine.item_component_offsets[index+1] as usize {
            let token=engine.item_components[p] as usize;let cache_token=engine.cache_tokens[token];
            let slot=if cache_token==u32::MAX{0}else{(q*2+profile)*engine.cached_component_count+cache_token as usize};
            let mut distance=if cache_token==u32::MAX{-1.0}else{engine.local_cache[slot]};
            if distance<0.0 {
                let token_length=(engine.component_offsets[token+1]-engine.component_offsets[token]) as usize;
                let difference=if query.component_whole[q]!=0{length.abs_diff(token_length)}else{length.saturating_sub(token_length)};
                if difference as f64*0.25>=best {
                    if !token_contains(engine,query,begin,end,token){continue;}
                    distance=0.0;
                }else{distance=token_distance(engine,query,begin,end,token,profile,false,query.component_whole[q]!=0,true);}
                if cache_token!=u32::MAX{engine.local_cache[slot]=distance;}
            }
            best=cost_min(best,distance);if best==0.0{break;}
        }
        let joined=engine.item_joined[index] as usize;
        if best!=0.0 {
            if token_contains(engine,query,begin,end,joined){best=0.0;}
            else if length>engine.component_max_lengths[index] as usize{best=cost_min(best,token_distance(engine,query,begin,end,joined,profile,true,false,true));}
        }
        best/query.component_scales[q]
}
unsafe fn component_cost(engine:&mut Engine,query:&Query,index:usize,evidence:f64)->f64 {
    let mut worst=0.0;let mut total=0.0;
    for q in 0..query.component_scales.len(){let normalized=component_distance(engine,query,index,q);if normalized>worst{worst=normalized;}total+=normalized;}
    if worst.is_finite(){(worst+evidence*(total-worst).max(0.0))*query.scale}else{f64::INFINITY}
}
unsafe fn lexical_evidence(engine:&mut Engine,query:&Query,index:usize,global_weight:f64,global_allowance:f64,mode:u32)->(f64,f64,bool){
    let profile=engine.identifiers[index] as usize;
    let value_length=if engine.nodes.is_empty(){(engine.offsets[index+1]-engine.offsets[index]) as usize}else{engine.nodes[engine.item_nodes[index] as usize].depth as usize};
    let mut intrinsic=f64::INFINITY;let mut base=f64::INFINITY;let mut exact_word=false;
    for at in engine.item_component_offsets[index] as usize..engine.item_component_offsets[index+1] as usize{
        let token=engine.item_components[at] as usize;if engine.component_lexical[token]==0{continue;}
        let cache_token=engine.cache_tokens[token];let slot=if cache_token==u32::MAX{0}else{profile*engine.cached_component_count+cache_token as usize};
        let mut distance=if cache_token==u32::MAX{-1.0}else{engine.lexical_cache[slot]};
        if distance<0.0{distance=token_distance(engine,query,0,query.characters.len(),token,profile,false,true,false);if cache_token!=u32::MAX{engine.lexical_cache[slot]=distance;}}
        if distance==0.0{exact_word=true;}
        let length=(engine.component_offsets[token+1]-engine.component_offsets[token]) as usize;
        let token_scale=(0.4*length as f64).max(if length>=4{1.9}else{1.0});let scale=query.scale.max(token_scale);
        let discounted=if distance<=global_allowance{distance*global_weight}else{distance-(1.0-global_weight)*global_allowance};
        let evidence=discounted*query.scale/scale;
        let literal=mode>=2&&token_contains(engine,query,0,query.characters.len(),token);
        intrinsic=intrinsic.min(if literal{0.0}else{evidence});
        base=base.min(evidence+if value_length==length{0.0}else{SUFFIX*global_weight});
    }
    (intrinsic,base,exact_word)
}
#[no_mangle]
pub extern "C" fn engine_abi_version()->u32 {6}
#[no_mangle]
pub unsafe extern "C" fn allocate(bytes:usize)->*mut u8 {
    if bytes==0 {std::ptr::null_mut()} else {alloc_zeroed(Layout::from_size_align_unchecked(bytes,8))}
}
#[no_mangle]
pub unsafe extern "C" fn release(pointer:*mut u8,bytes:usize) {
    if bytes>0&&!pointer.is_null(){dealloc(pointer,Layout::from_size_align_unchecked(bytes,8));}
}
#[no_mangle]
pub unsafe extern "C" fn create_engine(
    flat_len:usize,count:usize,alphabet:usize,node_count:usize,max_length:usize,
    component_flat_len:usize,component_offsets_len:usize,component_count:usize,item_components_len:usize
)->*mut Engine {
    // A trie already owns every symbol, edit cost and boundary used by global
    // alignment. ABI 6 omits the redundant scan payload in fast mode; the
    // bridge must skip construction fields 0, 1, 3 and 4 when node_count > 0.
    let scan_len=if node_count==0{flat_len}else{0};
    let scan_offsets=if node_count==0{count+1}else{0};
    Box::into_raw(Box::new(Engine {
        flat:vec![0;scan_len],offsets:vec![0;scan_offsets],characters:vec![0;alphabet],
        edits:vec![0.0;scan_len],boundaries:vec![0;scan_len],identifiers:vec![0;count],
        nodes:vec![Node::default();node_count],item_next:vec![-1;if node_count>0{count}else{0}],
        max_length,capacity:0,columns:Vec::new(),costs:vec![f64::INFINITY;count],
        minima:vec![0.0;max_length+1],partials:vec![0.0;max_length+1],results:Vec::new(),sort_results:true,
        active:vec![0;count],active_nodes:vec![0;node_count],item_nodes:vec![0;count],gated:false,
        component_flat:vec![0;component_flat_len],component_offsets:vec![0;component_offsets_len],component_count,
        item_component_offsets:vec![0;count+1],item_components:vec![0;item_components_len],
        item_joined:vec![0;count],component_max_lengths:vec![0;count],
        component_edits:vec![0.0;component_flat_len],component_pairs:vec![0;component_flat_len],
        local_rows:vec![0.0;(max_length+1)*3],local_cache:Vec::new(),local_cache_keys:Vec::new(),cache_tokens:vec![u32::MAX;component_count],cached_component_count:0,
        component_lexical:vec![0;component_count],lexical_cache:Vec::new(),lexical_cache_key:Vec::new(),intrinsics:Vec::new(),
    }))
}
// Construction-only ABI: JS fills Rust-owned storage directly, avoiding a
// temporary duplicate of the entire catalog in non-shrinkable WASM memory.
#[no_mangle]
pub unsafe extern "C" fn engine_buffer(engine:*mut Engine,field:u32)->*mut u8 {
    let e=&mut *engine;
    match field {
        0=>e.flat.as_mut_ptr() as *mut u8,1=>e.offsets.as_mut_ptr() as *mut u8,
        2=>e.characters.as_mut_ptr() as *mut u8,3=>e.edits.as_mut_ptr() as *mut u8,
        4=>e.boundaries.as_mut_ptr(),5=>e.identifiers.as_mut_ptr(),
        6=>e.nodes.as_mut_ptr() as *mut u8,7=>e.item_next.as_mut_ptr() as *mut u8,
        8=>e.component_flat.as_mut_ptr() as *mut u8,9=>e.component_offsets.as_mut_ptr() as *mut u8,
        10=>e.item_component_offsets.as_mut_ptr() as *mut u8,11=>e.item_components.as_mut_ptr() as *mut u8,
        12=>e.item_joined.as_mut_ptr() as *mut u8,13=>e.component_max_lengths.as_mut_ptr() as *mut u8,
        14=>e.component_edits.as_mut_ptr() as *mut u8,15=>e.component_pairs.as_mut_ptr() as *mut u8,16=>e.component_lexical.as_mut_ptr(),
        _=>std::ptr::null_mut()
    }
}
#[no_mangle]
pub unsafe extern "C" fn finish_engine(engine:*mut Engine) {
    let e=&mut *engine;
    for (node_index,node) in e.nodes.iter().enumerate(){let mut item=node.terminal;while item>=0{e.item_nodes[item as usize]=node_index as u32;item=e.item_next[item as usize];}}
    // Persist distances only for components that can actually be reused across
    // values. Unique components retain identical on-demand DP; computing one
    // twice (gate and final scoring) is cheaper than a huge mostly empty cache.
    // Each cached token still has separate slots for both scoring profiles.
    e.cached_component_count=0;e.cache_tokens.fill(u32::MAX);
    let mut occurrences=vec![0u8;e.component_count];
    for token in &e.item_components{let count=&mut occurrences[*token as usize];*count=(*count+1).min(2);}
    for (token,count) in occurrences.into_iter().enumerate(){if count>1{e.cache_tokens[token]=e.cached_component_count as u32;e.cached_component_count+=1;}}
}
#[no_mangle]
pub unsafe extern "C" fn destroy_engine(engine:*mut Engine) {if !engine.is_null(){drop(Box::from_raw(engine));}}
#[no_mangle]
pub unsafe extern "C" fn search(
    engine:*mut Engine,characters:*const u32,edits:*const f64,pairs:*const u32,substitutions:*const f64,
    routes:*const f64,length:usize,scale:f64,threshold:f64,smart:u32,prune:u32,
    components:*const u32,component_scales:*const f64,component_whole:*const u8,component_length:usize,reorders:*const u32,reorders_length:usize,identity_floors:*const f64,
    eligible:*const u8,has_eligible:u32,competition:f64,gate_component:i32,global_weight:f64,global_allowance:f64,component_evidence:f64,lexical:u32
)->usize {
    let engine=&mut *engine;engine.results.clear();
    let eligible=if has_eligible==0||engine.identifiers.is_empty(){&[]}else{slice::from_raw_parts(eligible,engine.identifiers.len())};
    if threshold>=1.0 {return 0;}
    if length==0 {
        for index in 0..engine.identifiers.len() {if eligible.is_empty()||eligible[index]!=0{engine.results.push(Match{score:1.0,cost:0.0,index:index as u32,pad:0});}}
        return engine.results.len();
    }
    let query=Query {
        characters:slice::from_raw_parts(characters,length),edits:slice::from_raw_parts(edits,length),
        pairs:slice::from_raw_parts(pairs,length),
        substitutions:if engine.characters.is_empty(){&[]}else{slice::from_raw_parts(substitutions,2*length*engine.characters.len())},
        routes:if routes.is_null()||engine.identifiers.is_empty(){&[]}else{slice::from_raw_parts(routes,engine.identifiers.len())},scale,
        identity_floors:if identity_floors.is_null()||engine.identifiers.is_empty(){&[]}else{slice::from_raw_parts(identity_floors,engine.identifiers.len())},
        eligible,
        components:if component_length==0{&[]}else{slice::from_raw_parts(components,component_length*2)},
        component_scales:if component_length==0{&[]}else{slice::from_raw_parts(component_scales,component_length)},
        component_whole:if component_length==0{&[]}else{slice::from_raw_parts(component_whole,component_length)},
        reorders:if reorders_length==0{&[]}else{slice::from_raw_parts(reorders,reorders_length)}
    };
    ensure_columns(engine,length);engine.costs.fill(f64::INFINITY);
    engine.local_cache.resize(component_length*2*engine.cached_component_count,-1.0);
    engine.local_cache_keys.resize_with(component_length,|| (Vec::new(),2));
    let group_length=2*engine.cached_component_count;
    for q in 0..component_length {
        let key=&query.characters[query.components[q*2] as usize..query.components[q*2+1] as usize];
        let old=&mut engine.local_cache_keys[q];
        if old.0!=key||old.1!=query.component_whole[q] {
            engine.local_cache[q*group_length..(q+1)*group_length].fill(-1.0);
            old.0.clear();old.0.extend_from_slice(key);old.1=query.component_whole[q];
        }
    }
    #[cfg(feature="python")]
    let log_threshold=libm::log(threshold);
    #[cfg(not(feature="python"))]
    let log_threshold=threshold.ln();
    let mut max_cost=if prune==0||threshold==0.0 {f64::INFINITY} else {-log_threshold*query.scale+1e-10};
    if max_cost.is_finite()&&!query.routes.is_empty()&&lexical==0 {
        let mut known_best=f64::INFINITY;
        for index in 0..engine.identifiers.len() {
            if !query.eligible.is_empty()&&query.eligible[index]==0{continue;}
            known_best=cost_min(known_best,query.route(index).max(query.identity_floor(index)));
            if known_best==0.0{break;}
        }
        let factor=competition*query.scale;
        if known_best<max_cost{max_cost=known_best+(max_cost-known_best)/(1.0+factor)+1e-10;}
    }
    let gate_length=if gate_component<0{0}else{query.components[gate_component as usize*2+1]-query.components[gate_component as usize*2]};
    engine.gated=prune!=0&&max_cost.is_finite()&&engine.identifiers.len()>=256&&component_length>=2&&gate_component>=0&&length>=2*gate_length as usize;
    if engine.gated {
        engine.active.fill(0);engine.active_nodes.fill(0);
        for index in 0..engine.identifiers.len() {
            if !query.eligible.is_empty()&&query.eligible[index]==0{continue;}
            if query.identity_floor(index)>max_cost{continue;}
            if query.route(index)>max_cost&&0.95*component_distance(engine,&query,index,gate_component as usize)*query.scale>max_cost{continue;}
            engine.active[index]=1;
            if !engine.nodes.is_empty(){let mut node=engine.item_nodes[index] as usize;while engine.active_nodes[node]==0{engine.active_nodes[node]=1;node=engine.nodes[node].parent as usize;}}
        }
    }
    let global_budget=if max_cost<=global_weight*global_allowance{max_cost/global_weight}else{max_cost+(1.0-global_weight)*global_allowance};
    if engine.nodes.is_empty(){scan_costs(engine,&query,smart!=0,prune!=0,global_budget);}
    else{trie_costs(engine,&query,smart!=0,prune!=0,global_budget);}
    for p in (0..query.reorders.len()).step_by(6) {
        let index=query.reorders[p] as usize;
        if (!query.eligible.is_empty()&&query.eligible[index]==0)||(engine.gated&&engine.active[index]==0) {continue;}
        let word_cost=token_distance(engine,&query,query.reorders[p+1] as usize,query.reorders[p+2] as usize,query.reorders[p+3] as usize,engine.identifiers[index] as usize,false,true,false);
        let flags=query.reorders[p+5];
        let mut reorder_cost=word_cost+0.24+0.12*query.reorders[p+4] as f64;
        if flags&1!=0{reorder_cost+=0.32;}if flags&2!=0{reorder_cost+=0.12;}
        engine.costs[index]=cost_min(engine.costs[index],reorder_cost);
    }
    if lexical!=0{
        engine.lexical_cache.resize(2*engine.cached_component_count,-1.0);
        if engine.lexical_cache_key!=query.characters{engine.lexical_cache.fill(-1.0);engine.lexical_cache_key.clear();engine.lexical_cache_key.extend_from_slice(query.characters);}
        engine.intrinsics.resize(engine.identifiers.len(),f64::INFINITY);
    }
    let mut best=f64::INFINITY;let mut exact_word=false;
    for index in 0..engine.identifiers.len() {
        if !query.eligible.is_empty()&&query.eligible[index]==0 {continue;}
        let alignment=engine.costs[index];let raw=if alignment<=global_allowance{alignment*global_weight}else{alignment-(1.0-global_weight)*global_allowance};let route=query.route(index);
        let local=if raw<=max_cost&&route>raw{component_cost(engine,&query,index,component_evidence)}else{raw};
        let mut cost=(if route<=raw{route}else{cost_min(route,raw+0.95*(local-raw).max(0.0))}).max(query.identity_floor(index));
        let mut intrinsic=cost;
        if lexical!=0{
            let word=lexical_evidence(engine,&query,index,global_weight,global_allowance,lexical);
            // Single alphabetic clauses only: <=0.32+SUFFIX is a literal
            // occurrence, not a keyboard/structured/reorder alias. Preserve
            // its existing position cost while retaining lexical competition.
            let literal_placement=lexical>=3&&route<=0.32+SUFFIX;
            if !literal_placement{cost=cost.min(word.1).max(query.identity_floor(index));}
            intrinsic=cost.min(word.0);exact_word|=word.2&&query.identity_floor(index)==0.0;engine.intrinsics[index]=intrinsic;
        }
        engine.costs[index]=cost;best=cost_min(best,intrinsic);
    }
    let effective_competition=competition*if lexical>=2&&exact_word{3.0}else{1.0};
    for index in 0..engine.identifiers.len() {
        if !query.eligible.is_empty()&&query.eligible[index]==0 {continue;}
        let base=engine.costs[index];if !base.is_finite()||base>max_cost{continue;}
        let evidence=if lexical!=0{engine.intrinsics[index]}else{base};
        let margin=(evidence-best).max(0.0);
        let cost=if margin==0.0{base}else{base+effective_competition*query.scale*margin};
        #[cfg(feature="python")]
        let score=libm::exp(-cost/query.scale);
        #[cfg(not(feature="python"))]
        let score=(-cost/query.scale).exp();
        if score>threshold{engine.results.push(Match{score,cost,index:index as u32,pad:0});}
    }
    if engine.sort_results {engine.results.sort_unstable_by(|a,b|b.score.total_cmp(&a.score).then(a.index.cmp(&b.index)));}
    engine.results.len()
}
#[no_mangle]
pub unsafe extern "C" fn results_ptr(engine:*const Engine)->*const Match {(&*engine).results.as_ptr()}


// Exact live Vec payload accounting for the unified bridge.
#[no_mangle]
pub unsafe extern "C" fn nearfind_live_bytes(pointer:*const Engine)->usize {
    let e=&*pointer;
    std::mem::size_of::<Engine>()
    +4*(e.flat.capacity()+e.offsets.capacity()+e.characters.capacity()+e.item_next.capacity()+e.item_nodes.capacity()+e.component_flat.capacity()+e.component_offsets.capacity()+e.item_component_offsets.capacity()+e.item_components.capacity()+e.item_joined.capacity()+e.component_max_lengths.capacity()+e.component_pairs.capacity()+e.cache_tokens.capacity()+e.lexical_cache_key.capacity())
    +8*(e.edits.capacity()+e.columns.capacity()+e.costs.capacity()+e.minima.capacity()+e.partials.capacity()+e.component_edits.capacity()+e.local_rows.capacity()+e.local_cache.capacity()+e.lexical_cache.capacity()+e.intrinsics.capacity())
    +e.boundaries.capacity()+e.identifiers.capacity()+e.active.capacity()+e.active_nodes.capacity()+e.component_lexical.capacity()
    +std::mem::size_of::<Node>()*e.nodes.capacity()+std::mem::size_of::<Match>()*e.results.capacity()
    +std::mem::size_of::<(Vec<u32>,u8)>()*e.local_cache_keys.capacity()+e.local_cache_keys.iter().map(|x|x.0.capacity()*4).sum::<usize>()
}

#[no_mangle]
pub unsafe extern "C" fn nearfind_cache_tokens(pointer:*const Engine)->usize{(*pointer).cached_component_count}
#[no_mangle]
pub unsafe extern "C" fn nearfind_cache_bytes(pointer:*const Engine)->usize{(*pointer).local_cache.capacity()*8}
