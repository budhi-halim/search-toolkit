import fs from 'node:fs/promises';
const root = new URL('../', import.meta.url);
const target = new URL('python/search_toolkit/runtime/', root);
await fs.rm(target, { recursive: true, force: true });
await fs.mkdir(target, { recursive: true });
for (const entry of ['src', 'prebuilt', 'LICENSE']) await fs.cp(new URL(entry, root), new URL(entry, target), { recursive: true });
