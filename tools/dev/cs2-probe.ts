// What a CS2 demo is and where it breaks (plan F6 spike). Read only.
// Usage: tsx tools/dev/cs2-probe.ts <demo.dem> [more.dem ...] [--msgs]
import { basename } from 'node:path';
import { FileFrames, DemCmd, payloadOf, parseFileHeader, parseFileInfo, packetData } from '../../engine/src/source2/demo.js';
import { readNetMessages } from '../../engine/src/source2/netmsg.js';
import { isLegacyRemoveAllDecals } from '../../engine/src/source2/repair.js';

const args = process.argv.slice(2);
const wantMsgs = args.includes('--msgs');
for (const path of args.filter((a) => !a.startsWith('--'))) {
  const t0 = Date.now();
  const ff = new FileFrames(path);
  console.log(`\n== ${basename(path)}  (${(ff.size / 1e6).toFixed(1)} MB)`);
  console.log(`header offsets: fileInfo=${ff.fileInfoOffset} spawnGroups=${ff.spawnGroupsOffset}`);
  const cmdCount = new Map<number, number>();
  const msgCount = new Map<number, number>();
  let legacy138 = 0;
  let other138 = 0;
  let lastTick = 0;
  let stopSeen = false;
  let fileInfoAt = -1;
  let packets = 0;
  let badPackets = 0;
  for (const f of ff.frames()) {
    cmdCount.set(f.cmd, (cmdCount.get(f.cmd) ?? 0) + 1);
    if (f.tick >= 0 && f.tick > lastTick && f.tick < 1e8) lastTick = f.tick;
    if (f.cmd === DemCmd.Stop) stopSeen = true;
    if (f.cmd === DemCmd.FileHeader) {
      const h = parseFileHeader(payloadOf(f));
      console.log('file header:', JSON.stringify(h));
    }
    if (f.cmd === DemCmd.FileInfo) {
      fileInfoAt = f.offset;
      const i = parseFileInfo(payloadOf(f));
      console.log(`file info @${f.offset}: time=${i.playbackTime?.toFixed(1)}s ticks=${i.playbackTicks} frames=${i.playbackFrames} rounds=${i.roundStartTicks.length}`);
    }
    if (wantMsgs && (f.cmd === DemCmd.Packet || f.cmd === DemCmd.SignonPacket || f.cmd === DemCmd.FullPacket)) {
      packets++;
      try {
        const pd = packetData(f.cmd, payloadOf(f));
        if (!pd) continue;
        const { msgs } = readNetMessages(pd.data, (t) => t === 138);
        for (const m of msgs) {
          msgCount.set(m.type, (msgCount.get(m.type) ?? 0) + 1);
          if (m.type === 138) (isLegacyRemoveAllDecals(m.payload) ? legacy138++ : other138++);
        }
      } catch (e) {
        if (badPackets++ < 3) console.log(`  packet @${f.offset} tick ${f.tick}: ${(e as Error).message}`);
      }
    }
  }
  const names = Object.fromEntries([...cmdCount].map(([k, v]) => [DemCmd[k] ?? `cmd${k}`, v]));
  console.log('frames:', JSON.stringify(names));
  console.log(`last tick ${lastTick} (${(lastTick / 64 / 60).toFixed(1)} min at 64/s); Stop frame: ${stopSeen}; whole frames end at ${ff.lastEnd} of ${ff.size}${ff.lastEnd < ff.size ? ' (CUT OFF)' : ''}`);
  if (ff.fileInfoOffset !== 0 && ff.fileInfoOffset !== fileInfoAt) console.log(`!! header fileInfo offset ${ff.fileInfoOffset} but FileInfo frame found at ${fileInfoAt}`);
  if (wantMsgs) {
    console.log(`packets ${packets}, unreadable ${badPackets}; type 138: legacy RemoveAllDecals ${legacy138}, other ${other138}`);
    const top = [...msgCount].sort((a, b) => b[1] - a[1]);
    console.log('message types:', top.map(([k, v]) => `${k}:${v}`).join(' '));
  }
  console.log(`(${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  ff.close();
}
