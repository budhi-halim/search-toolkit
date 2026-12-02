// In-process native transport. Query preparation uses the browser library's code.
export async function instantiateEngine() {
  let buffer = new ArrayBuffer(65536), end = 8;
  const free = [], allocations = new Map(), fields = [];
  let resultsPointer = 0, resultsCapacity = 0;
  function allocate(size) {
    size = Math.ceil(size / 8) * 8;
    const slot = free.findIndex(block => block.size >= size);
    if (slot >= 0) {
      const block = free.splice(slot, 1)[0];
      if (block.size > size) free.push({ pointer: block.pointer + size, size: block.size - size });
      allocations.set(block.pointer, size);
      return block.pointer;
    }
    if (end + size > 1024 * 1024 * 1024) throw new RangeError('Native transfer buffer exceeds one GiB');
    if (end + size > buffer.byteLength) {
      const next = new ArrayBuffer(Math.max(buffer.byteLength * 2, end + size));
      new Uint8Array(next).set(new Uint8Array(buffer));
      buffer = next;
    }
    const pointer = end; end += size; allocations.set(pointer, size);
    return pointer;
  }
  function release(pointer) {
    const size = allocations.get(pointer);
    if (size === undefined) return;
    allocations.delete(pointer);
    free.push({ pointer, size }); free.sort((a,b) => a.pointer-b.pointer);
    for (let i=free.length-2;i>=0;i--) {
      if (free[i].pointer+free[i].size===free[i+1].pointer) {
        free[i].size+=free[i+1].size; free.splice(i+1,1);
      }
    }
    const last=free.at(-1);
    if (last && last.pointer+last.size===end) { end=last.pointer; free.pop(); }
  }
  const host = (op,args) => __searchNative(op,args,buffer);
  const wasm = {
    native: true, memory: {get buffer(){return buffer;}}, allocate, release,
    unified_abi_version:()=>2, engine_abi_version:()=>6,
    create_engine(...d) {
      const scan=d[3]===0;
      const sizes=[scan?d[0]*4:0,scan?(d[1]+1)*4:0,d[2]*4,scan?d[0]*8:0,scan?d[0]:0,d[1],
        d[3]*40,scan?0:d[1]*4,d[5]*4,d[6]*4,(d[1]+1)*4,d[8]*4,d[1]*4,d[1]*4,d[5]*8,d[5]*4,d[7]];
      for (const size of sizes) fields.push({pointer:allocate(Math.max(size,8)),size});
      return host('create',d);
    },
    engine_buffer:(handle,field)=>fields[field].pointer,
    finish_engine(handle) {
      for(let i=0;i<fields.length;i++) {
        const field=fields[i];
        if(field.size)host('fill',[handle,i,field.pointer,field.size]);
        release(field.pointer);
      }
      fields.length=0;
      host('finish',[handle]);
    },
    unified_create:(handle,pointer,length)=>host('prepare',[handle,pointer,length]),
    unified_search:(handle,pointer,length)=>host('search',[handle,pointer,length]),
    unified_results_ptr(handle) {
      const result=host('results',[handle]);
      if(result.byteLength>resultsCapacity) {
        release(resultsPointer); resultsCapacity=Math.max(64,result.byteLength);
        resultsPointer=allocate(resultsCapacity);
      }
      if(result.byteLength)new Uint8Array(buffer,resultsPointer,result.byteLength).set(new Uint8Array(result));
      return resultsPointer;
    },
    nearfind_cache_tokens:handle=>host('tokens',[handle]),
    nearfind_live_bytes:handle=>host('native_bytes',[handle]),
    unified_data_bytes:handle=>host('data_bytes',[handle]),
    unified_workspace_bytes:handle=>host('workspace_bytes',[handle]),
    unified_destroy:handle=>host('destroy',[handle]),
    destroy_engine:handle=>host('destroy',[handle]),
  };
  return {wasm,sourceMs:0,moduleCompileMs:0,instantiateMs:0};
}
