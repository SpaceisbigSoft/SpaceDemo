// Spike helper (plan F6): copy a CS2 demo with its ServerInfo network version changed. Never overwrites.
// Usage: tsx tools/dev/cs2-setversion.ts <in.dem> <out.dem> <version> [--header]
import { setCs2NetworkVersion } from '../../engine/src/source2/repair.js';
const [i, o, v, h] = process.argv.slice(2);
const r = setCs2NetworkVersion(i, o, Number(v), h === '--header');
console.log(`${o}: ServerInfo changed ${r.changed}x, ${r.outBytes} bytes`);
