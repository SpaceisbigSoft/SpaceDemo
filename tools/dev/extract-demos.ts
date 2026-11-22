// Copies every .dem in a folder tree, loose or inside zips, into one output folder, for the real-demo tests
// (CDF_DEMOS reads a folder of plain .dem files). Usage: tsx tools/dev/extract-demos.ts <from folder> <to folder>
// Originals are only read; a file already in the output folder is kept (never overwritten); names that clash get the
// zip's name in front.
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { listZip, readZipEntry } from '../../engine/src/zip.js';

const [from, to] = process.argv.slice(2);
if (!from || !to) throw new Error('usage: extract-demos.ts <from folder> <to folder>');
mkdirSync(to, { recursive: true });
let copied = 0, kept = 0;
const target = (name: string, zip?: string): string => {
  const safe = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  const p = join(to, safe);
  return zip && existsSync(p) ? join(to, `${basename(zip, extname(zip))}_${safe}`.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')) : p;
};
const walk = (dir: string): void => {
  for (const e of readdirSync(dir).sort()) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) { walk(p); continue; }
    const ext = extname(e).toLowerCase();
    if (ext === '.dem') {
      const out = target(e);
      if (existsSync(out)) { kept++; continue; }
      copyFileSync(p, out); copied++;
    } else if (ext === '.zip') {
      for (const entry of listZip(p)) {
        if (extname(entry.name).toLowerCase() !== '.dem') continue;
        const out = target(entry.name.split(/[\\/]/).pop()!, e);
        if (existsSync(out)) { kept++; continue; }
        writeFileSync(out, readZipEntry(p, entry), { flag: 'wx' }); copied++;
      }
    }
  }
};
walk(from);
console.log(`demos copied ${copied}, already there ${kept}, into ${to}`);
