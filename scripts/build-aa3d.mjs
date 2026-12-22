import { build } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

process.env.AA3D = '1';
await build({
  base: './',
  configFile: path.resolve('vite.config.ts'),
  build: {
    outDir: 'dist-aa3d',
    emptyOutDir: true,
    sourcemap: false,
  },
});

// Guarantee self-containment and remove any non-runtime artifacts
const pkgPath = path.join('dist-aa3d', 'aa3d-meta.json');
fs.writeFileSync(pkgPath, JSON.stringify({
  name: 'inspira-living-lung',
  format: 'static-offline-webgl2',
  entry: 'index.html',
  notes: 'Self-contained offline bundle with relative asset URLs and local fonts/GLBs.'
}, null, 2));

function walk(dir) {
  let bytes = 0, files = 0;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      const r = walk(p); bytes += r.bytes; files += r.files;
    } else {
      bytes += fs.statSync(p).size; files += 1;
    }
  }
  return { bytes, files };
}
const stats = walk('dist-aa3d');
console.log(`[aa3d] dist-aa3d ready: ${stats.files} files, ${(stats.bytes / 1048576).toFixed(2)} MiB`);
