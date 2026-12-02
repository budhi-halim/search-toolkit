//! Owned native handles and checked packet buffers for the Python extension.
//! The same scorer and Boolean evaluator are compiled for the host CPU.
use super::*;
use std::collections::HashMap;

struct Pending {
    pointer: *mut nearfind::Engine,
    sizes: [usize; 17],
}
struct Index {
    pointer: *mut Unified,
    alphabet: usize,
    values: usize,
}
#[derive(Default)]
pub struct Host {
    next: u32,
    pending: HashMap<u32, Pending>,
    indexes: HashMap<u32, Index>,
}
// The extension serializes all access through a mutex and the QuickJS runtime lock.
unsafe impl Send for Host {}
pub enum Reply { Number(usize), Bytes(Vec<u8>) }

fn argument(args: &[u32], i: usize) -> Result<usize, String> {
    args.get(i).map(|x| *x as usize).ok_or_else(|| "Missing native argument".into())
}
fn range(bytes: &[u8], start: usize, len: usize) -> Result<&[u8], String> {
    let end = start.checked_add(len).ok_or("Native buffer overflow")?;
    bytes.get(start..end).ok_or_else(|| "Native buffer range is invalid".into())
}
impl Host {
    fn id(&mut self) -> u32 { self.next += 1; self.next }
    pub fn call(&mut self, operation: &str, args: &[u32], bytes: &[u8]) -> Result<Reply, String> {
        let id = argument(args, 0)? as u32;
        match operation {
            "create" => {
                if args.len() != 9 { return Err("Expected nine catalog dimensions".into()); }
                let d: Vec<usize> = args.iter().map(|x| *x as usize).collect();
                let scan = d[3] == 0;
                let sizes = [
                    if scan {d[0]*4} else {0}, if scan {(d[1]+1)*4} else {0},
                    d[2]*4, if scan {d[0]*8} else {0}, if scan {d[0]} else {0}, d[1],
                    d[3]*40, if scan {0} else {d[1]*4}, d[5]*4, d[6]*4,
                    (d[1]+1)*4, d[8]*4, d[1]*4, d[1]*4, d[5]*8, d[5]*4, d[7],
                ];
                if sizes.iter().sum::<usize>() > 1024*1024*1024 {
                    return Err("Native catalog exceeds one GiB".into());
                }
                let pointer = unsafe { nearfind::create_engine(d[0],d[1],d[2],d[3],d[4],d[5],d[6],d[7],d[8]) };
                let id = self.id();
                self.pending.insert(id, Pending { pointer, sizes });
                Ok(Reply::Number(id as usize))
            }
            "fill" => {
                let p = self.pending.get(&id).ok_or("Unknown pending engine")?;
                let field = argument(args,1)?;
                let size = *p.sizes.get(field).ok_or("Unknown catalog field")?;
                let input = range(bytes,argument(args,2)?,argument(args,3)?)?;
                if input.len()!=size { return Err("Catalog buffer length mismatch".into()); }
                if size > 0 { unsafe { std::ptr::copy_nonoverlapping(input.as_ptr(),nearfind::engine_buffer(p.pointer,field as u32),size); } }
                Ok(Reply::Number(0))
            }
            "finish" => {
                let p = self.pending.get(&id).ok_or("Unknown pending engine")?;
                unsafe { nearfind::finish_engine(p.pointer); }
                Ok(Reply::Number(0))
            }
            "prepare" => {
                let p = self.pending.get(&id).ok_or("Unknown pending engine")?;
                let packet = range(bytes,argument(args,1)?,argument(args,2)?)?;
                let pointer = unsafe { unified_create(p.pointer,packet.as_ptr(),packet.len()) };
                if pointer.is_null() { return Err("Invalid native catalog packet".into()); }
                let p = self.pending.remove(&id).unwrap();
                self.indexes.insert(id,Index {pointer,alphabet:p.sizes[2]/4,values:p.sizes[5]});
                Ok(Reply::Number(id as usize))
            }
            "search" => {
                let index = self.indexes.get_mut(&id).ok_or("Unknown search index")?;
                let start = argument(args,1)?;
                let len = argument(args,2)?;
                let packet = range(bytes,start,len)?;
                let plan = Plan::parse(packet,unsafe {(*index.pointer).rows})
                    .map_err(|_| "Invalid query packet")?;
                for leaf in &plan.leaves {
                    if let Some(q) = &leaf.native {
                        let buffers = [
                            (q.chars,q.length,4,false),(q.edits,q.length,8,false),(q.pairs,q.length,4,false),
                            (q.substitutions,2*q.length*index.alphabet,8,false),
                            (q.routes,index.values,8,true),(q.identity_floors,index.values,8,true),
                            (q.components,2*q.component_count,4,false),(q.component_scales,q.component_count,8,false),
                            (q.component_whole,q.component_count,1,false),(q.reorders,q.reorders_length,4,false),
                        ];
                        for (offset,count,width,optional) in buffers {
                            if offset==0 && (optional || count==0) { continue; }
                            if offset==0 { return Err("Missing query buffer".into()); }
                            if offset as usize % width != 0 { return Err("Misaligned query buffer".into()); }
                            range(bytes,offset as usize,count.checked_mul(width).ok_or("Query buffer overflow")?)?;
                        }
                    }
                }
                // A Vec<u64> guarantees alignment for every f64/u32 query array.
                let mut arena = vec![0u64;bytes.len().div_ceil(8)];
                let base = arena.as_mut_ptr().cast::<u8>();
                unsafe { std::ptr::copy_nonoverlapping(bytes.as_ptr(),base,bytes.len()); }
                let count = unsafe { search_in_arena(index.pointer,base.add(start),len,base) };
                if count < 0 { return Err(if count==-2 {"too_complex: Native score workspace exceeds 256 MiB"} else {"Native query failed"}.into()); }
                Ok(Reply::Number(count as usize))
            }
            "results" => {
                let index = self.indexes.get(&id).ok_or("Unknown search index")?;
                let results = unsafe { &(*index.pointer).results };
                let bytes = unsafe { slice::from_raw_parts(results.as_ptr().cast::<u8>(),results.len()*size_of::<ResultRow>()) };
                Ok(Reply::Bytes(bytes.to_vec()))
            }
            "tokens" | "native_bytes" | "data_bytes" | "workspace_bytes" => {
                let index = self.indexes.get(&id).ok_or("Unknown search index")?;
                let value = unsafe {
                    match operation {
                        "tokens" => nearfind::nearfind_cache_tokens((*index.pointer).near),
                        "native_bytes" => nearfind::nearfind_live_bytes((*index.pointer).near),
                        "data_bytes" => unified_data_bytes(index.pointer),
                        _ => unified_workspace_bytes(index.pointer),
                    }
                };
                Ok(Reply::Number(value))
            }
            "destroy" => {
                if let Some(index)=self.indexes.remove(&id) { unsafe { unified_destroy(index.pointer); } }
                if let Some(pending)=self.pending.remove(&id) { unsafe { nearfind::destroy_engine(pending.pointer); } }
                Ok(Reply::Number(0))
            }
            _ => Err("Unknown native operation".into()),
        }
    }
}
impl Drop for Host {
    fn drop(&mut self) {
        for (_,index) in self.indexes.drain() { unsafe { unified_destroy(index.pointer); } }
        for (_,pending) in self.pending.drain() { unsafe { nearfind::destroy_engine(pending.pointer); } }
    }
}
