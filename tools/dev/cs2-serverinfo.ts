// Spike helper (plan F6): dump the CSVCMsg_ServerInfo (netmessage 40) fields of a CS2 demo. Read only.
import { FileFrames, DemCmd, payloadOf, packetData } from '../../engine/src/source2/demo.js';
import { readNetMessages } from '../../engine/src/source2/netmsg.js';
import { fields } from '../../engine/src/source2/proto.js';

for (const path of process.argv.slice(2)) {
  const ff = new FileFrames(path);
  console.log(`== ${path}`);
  let n = 0;
  for (const f of ff.frames()) {
    if (f.cmd !== DemCmd.SignonPacket && f.cmd !== DemCmd.Packet) continue;
    const pd = packetData(f.cmd, payloadOf(f));
    if (!pd) continue;
    for (const m of readNetMessages(pd.data, (t) => t === 40).msgs) {
      if (m.type !== 40) continue;
      for (const x of fields(m.payload)) {
        const v = x.wire === 2 ? JSON.stringify(Buffer.from(x.bytes!).toString('latin1').slice(0, 200)) + ` (${x.bytes!.length} B)` : x.value;
        console.log(`  field ${x.num} w${x.wire}: ${v}`);
      }
      n++;
    }
    if (n || f.cmd === DemCmd.Packet) break;
  }
  ff.close();
}
