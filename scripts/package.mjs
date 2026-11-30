import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { zipSync } from 'fflate';

const dist = 'dist';
// Ship third-party license texts with the build.
mkdirSync(join(dist, 'licenses'), { recursive: true });
copyFileSync('node_modules/@mozilla/readability/LICENSE.md', join(dist, 'licenses', 'readability-LICENSE.md'));
copyFileSync('node_modules/fflate/LICENSE', join(dist, 'licenses', 'fflate-LICENSE'));
writeFileSync(join(dist, 'licenses', 'NOTICE.txt'),
  'TabToBook includes:\n- @mozilla/readability (Apache License 2.0), (c) Arc90 Inc and Mozilla\n- fflate (MIT License), (c) 2023 Arjun Barrett\n');

const files = {};
const walk = (d) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else files[relative(dist, p).split('\\').join('/')] = readFileSync(p);
  }
};
walk(dist);
const manifest = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));
mkdirSync('release', { recursive: true });
const out = `release/tabtobook-${manifest.version}.zip`;
writeFileSync(out, zipSync(files, { level: 9 }));
console.log(`packaged ${out} (${Object.keys(files).length} files)`);
