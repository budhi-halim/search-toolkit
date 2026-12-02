import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const python = process.env.SEARCH_TOOLKIT_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3');
const restored = spawnSync(python, ['scripts/restore-study-archives.py'], { cwd: root, stdio: 'inherit' });
if (restored.status !== 0) throw new Error('Could not restore historical study archives');
await import('./package-python.mjs');
await fs.rm(dist, { recursive: true, force: true, filter: source => !source.includes('.gz.parts') });
await fs.mkdir(dist, { recursive: true });
for (const relative of ['index.html', 'app.js', 'styles.css', 'ui-worker.js', 'site', 'README.md', 'LICENSE', 'NOTICE.txt', 'CHANGELOG.md', 'examples', 'src', 'prebuilt', 'studies', 'docs', 'vendor']) {
  await fs.cp(path.join(root, relative), path.join(dist, relative), { recursive: true, force: true, filter: source => !source.includes('.gz.parts') });
}
await import('./package.mjs');
console.log(JSON.stringify({ built: dist }));
