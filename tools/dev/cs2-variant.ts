// Spike helper (plan F6): write test copies of a CS2 demo without some frame kinds, for the owner to try in CS2.
// Usage: tsx tools/dev/cs2-variant.ts <in.dem> <out.dem> <cmd numbers to leave out, comma-separated, e.g. 16,17>
// Never overwrites; the original is only read.
import { copyCs2DemoWithout } from '../../engine/src/source2/repair.js';

const [inPath, outPath, list] = process.argv.slice(2);
if (!inPath || !outPath || !list) {
  console.error('usage: cs2-variant <in.dem> <out.dem> <cmds e.g. 16,17>');
  process.exit(2);
}
const skip = new Set(list.split(',').map(Number));
const r = copyCs2DemoWithout(inPath, outPath, (f) => skip.has(f.cmd));
console.log(`${outPath}: ${r.written} frames written, ${r.skipped} left out, ${r.outBytes} bytes`);
