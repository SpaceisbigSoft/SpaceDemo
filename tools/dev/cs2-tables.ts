// Spike helper (plan F6): list a CS2 demo's string tables (CreateStringTable netmessages + the DEM_StringTables frame)
// and search their (decompressed) data for a text. Read only. Usage: tsx tools/dev/cs2-tables.ts <demo> [text]
import { FileFrames, DemCmd, payloadOf, packetData } from '../../engine/src/source2/demo.js';
import { readNetMessages } from '../../engine/src/source2/netmsg.js';
import { fields, firstFields, str } from '../../engine/src/source2/proto.js';
import { snappyDecompress } from '../../engine/src/source2/snappy.js';

const [path, text] = process.argv.slice(2);
const needle = text ? Buffer.from(text, 'latin1') : undefined;
const ff = new FileFrames(path);
let n = 0;
for (const f of ff.frames()) {
  if (n++ > 60) break;
  if (f.cmd === DemCmd.StringTables) {
    for (const t of fields(payloadOf(f))) {
      if (t.num !== 1 || !t.bytes) continue;
      const m = firstFields(t.bytes);
      let items = 0;
      let hits = '';
      for (const it of fields(t.bytes)) {
        if (it.num !== 2 || !it.bytes) continue;
        items++;
        const im = firstFields(it.bytes);
        const s = str(im.get(1)) ?? '';
        const d = im.get(2)?.bytes;
        if (needle && (Buffer.from(s, 'latin1').indexOf(needle) >= 0 || (d && Buffer.from(d).indexOf(needle) >= 0))) hits += ` [hit: "${s.slice(0, 80)}" data ${d?.length ?? 0} B]`;
      }
      console.log(`DEM_StringTables @tick ${f.tick}: ${str(m.get(1))} items=${items}${hits}`);
    }
  }
  if (f.cmd !== DemCmd.SignonPacket && f.cmd !== DemCmd.Packet) continue;
  const pd = packetData(f.cmd, payloadOf(f));
  if (!pd) continue;
  for (const msg of readNetMessages(pd.data, (t) => t === 44).msgs) {
    if (msg.type !== 44) continue;
    const m = firstFields(msg.payload);
    let data = m.get(7)?.bytes ?? new Uint8Array(0);
    const compressed = m.get(9)?.value === 1;
    if (compressed && data.length) data = snappyDecompress(data);
    const hit = needle && Buffer.from(data).indexOf(needle) >= 0 ? `  HIT at ${Buffer.from(data).indexOf(needle)}` : '';
    console.log(`CreateStringTable "${str(m.get(1))}" entries=${m.get(2)?.value} fixed=${m.get(3)?.value} flags=${m.get(6)?.value} data=${data.length} B${compressed ? ' (snappy)' : ''} varintbits=${m.get(10)?.value}${hit}`);
  }
}
ff.close();
