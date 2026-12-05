// Spike helper (plan F6): find an ASCII string in a CS2 demo's (decompressed) frames and netmessages. Read only.
// Usage: tsx tools/dev/cs2-find.ts <demo> <text> [maxFrames]
import { FileFrames, DemCmd, payloadOf, packetData } from '../../engine/src/source2/demo.js';
import { readNetMessages } from '../../engine/src/source2/netmsg.js';

const [path, text, maxS] = process.argv.slice(2);
const needle = text.startsWith('hex:') ? Buffer.from(text.slice(4), 'hex') : Buffer.from(text, 'latin1');
const max = Number(maxS ?? 400);
const ff = new FileFrames(path);
let i = 0;
for (const f of ff.frames()) {
  if (i++ > max) break;
  const p = Buffer.from(payloadOf(f));
  if (p.indexOf(needle) < 0) continue;
  let where = `frame #${i} ${DemCmd[f.cmd]} tick ${f.tick} @${f.offset}`;
  const pd = packetData(f.cmd, p);
  if (pd) {
    for (const m of readNetMessages(pd.data).msgs) {
      const at = Buffer.from(m.payload).indexOf(needle);
      if (at >= 0) where += ` | netmsg ${m.type} at payload byte ${at}: ${JSON.stringify(Buffer.from(m.payload).subarray(Math.max(0, at - 60), at + 40).toString('latin1'))}`;
    }
  } else {
    const at = p.indexOf(needle);
    where += ` | byte ${at}: ${JSON.stringify(p.subarray(Math.max(0, at - 60), at + 40).toString('latin1'))}`;
  }
  console.log(where);
}
ff.close();
