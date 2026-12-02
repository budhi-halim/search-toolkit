export async function instantiateEngine(options) {
  let bytes = options.wasmBytes, sourceMs = 0;
  if (bytes === undefined) {
    const began = performance.now(), url = options.wasmUrl ?? new URL('../prebuilt/search.wasm', import.meta.url), href = url instanceof URL ? url : new URL(url, import.meta.url);
    if (href.protocol === 'file:' && typeof process !== 'undefined' && process.versions?.node) { const module = 'node:fs/promises'; bytes = await (await import(module)).readFile(href); }
    else { const response = await fetch(href); if (!response.ok) throw new Error(`Could not load the Rust/WASM search module (HTTP ${response.status}).`); bytes = await response.arrayBuffer(); }
    sourceMs = performance.now() - began;
  }
  const moduleStarted = performance.now(), compiled = bytes instanceof WebAssembly.Module ? bytes : await WebAssembly.compile(bytes), moduleCompileMs = performance.now() - moduleStarted;
  const instantiateStarted = performance.now(), instance = await WebAssembly.instantiate(compiled, {}), wasm = instance.exports, instantiateMs = performance.now() - instantiateStarted;
  return { wasm, sourceMs, moduleCompileMs, instantiateMs };
}
