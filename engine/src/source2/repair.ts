// Repairs for CS2 demos (plan F6). Writes a new file; the original is only read.
//
// (b) Demos recorded before the 8/9 July 2026 CS2 update stop in today's game with "Failed to parse message" at
//     netmessage type 138 (CEntityMessageRemoveAllDecals). Facts and the strict match rule come from unicbm's
//     cs2-demo-playback-fix-260720 (Apache-2.0, docs/TYPE138_COMPATIBILITY.md); this is our own code:
//     a type-138 record is dropped only when its payload is exactly the legacy layout
//       field 1 varint == 1, then field 2 = a message holding only field 1 (varint that fits in 32 bits)
//     and nothing else. Anything unfamiliar is kept. Kept records keep their exact bits; only changed frames are
//     rebuilt (protobuf lengths, a raw Snappy block when the frame was compressed, the frame size); the header offsets
//     at bytes 8 and 12 are moved to the new FileInfo / SpawnGroups frame positions.
import { openSync, writeSync, closeSync, existsSync } from 'node:fs';
import { FileFrames, DemCmd, payloadOf, packetData, DEM_IS_COMPRESSED, type Cs2Frame } from './demo.js';
import { readNetMessages, dropNetMessages } from './netmsg.js';
import { fields, replaceBytesField, varintBytes, ProtoError } from './proto.js';
import { snappyCompress } from './snappy.js';

export const REMOVE_ALL_DECALS = 138;

export function isLegacyRemoveAllDecals(p: Uint8Array): boolean {
  try {
    const fs = [...fields(p)];
    if (fs.length !== 2) return false;
    const [a, b] = fs;
    if (a.num !== 1 || a.wire !== 0 || a.value !== 1) return false;
    if (b.num !== 2 || b.wire !== 2 || !b.bytes) return false;
    const inner = [...fields(b.bytes)];
    return inner.length === 1 && inner[0].num === 1 && inner[0].wire === 0 && inner[0].value! <= 0xffffffff;
  } catch (e) {
    if (e instanceof ProtoError) return false;
    throw e;
  }
}

export interface Cs2RepairReport {
  frames: number;
  changedFrames: number;
  droppedMessages: number;
  /** True when nothing needed changing (no file written). */
  clean: boolean;
  /** Recording was cut off: the file ends inside a frame or has no Stop frame. */
  cutOff: boolean;
  outBytes?: number;
}

/** The frame with a dropped-138 packet rebuilt, or undefined when it has nothing to drop. */
function repairFrame(f: Cs2Frame): { bytes: Uint8Array; dropped: number } | undefined {
  if (f.cmd !== DemCmd.Packet && f.cmd !== DemCmd.SignonPacket && f.cmd !== DemCmd.FullPacket) return undefined;
  const payload = payloadOf(f);
  const pd = packetData(f.cmd, payload);
  if (!pd) return undefined;
  const { msgs } = readNetMessages(pd.data, (t) => t === REMOVE_ALL_DECALS);
  const drop = msgs.filter((m) => m.type === REMOVE_ALL_DECALS && isLegacyRemoveAllDecals(m.payload));
  if (!drop.length) return undefined;
  const set = new Set(drop);
  const newData = dropNetMessages(pd.data, msgs, (m) => set.has(m));
  let newPayload: Uint8Array;
  if (pd.outer) {
    const newOuter = replaceBytesField(pd.outer.bytes!, pd.field, newData);
    newPayload = replaceBytesField(payload, pd.outer, newOuter);
  } else {
    newPayload = replaceBytesField(payload, pd.field, newData);
  }
  const stored = f.compressed ? snappyCompress(newPayload) : newPayload;
  // Re-read the original head: command and tick varints stay byte-identical, only the size changes.
  let p = 0;
  const skip = () => {
    while (f.head[p] & 0x80) p++;
    p++;
  };
  skip();
  skip();
  const cmdTick = f.head.subarray(0, p);
  const size = varintBytes(stored.length);
  const out = new Uint8Array(cmdTick.length + size.length + stored.length);
  out.set(cmdTick, 0);
  out.set(size, cmdTick.length);
  out.set(stored, cmdTick.length + size.length);
  return { bytes: out, dropped: drop.length };
}

/** Scan only: how many legacy type-138 records the demo holds. */
export function scanCs2Demo(path: string): Cs2RepairReport {
  const ff = new FileFrames(path);
  let frames = 0;
  let changed = 0;
  let dropped = 0;
  let stop = false;
  try {
    for (const f of ff.frames()) {
      frames++;
      if (f.cmd === DemCmd.Stop) stop = true;
      const r = repairFrame(f);
      if (r) {
        changed++;
        dropped += r.dropped;
      }
    }
    const cutOff = ff.lastEnd < ff.size || !stop;
    return { frames, changedFrames: changed, droppedMessages: dropped, clean: changed === 0, cutOff };
  } finally {
    ff.close();
  }
}

/** Write a repaired copy to `outPath` (must not exist). Returns the report; writes nothing when clean. */
export function repairCs2Demo(inPath: string, outPath: string): Cs2RepairReport {
  if (existsSync(outPath)) throw new Error(`${outPath} already exists (SpaceDemo never overwrites)`);
  const scan = scanCs2Demo(inPath);
  if (scan.clean) return scan;
  const ff = new FileFrames(inPath);
  const fd = openSync(outPath, 'wx');
  let out = 16;
  let fileInfoNew = 0;
  let spawnNew = 0;
  try {
    writeSync(fd, new Uint8Array(16), 0, 16, 0);
    for (const f of ff.frames()) {
      if (f.offset === ff.fileInfoOffset) fileInfoNew = out;
      if (f.offset === ff.spawnGroupsOffset) spawnNew = out;
      const r = repairFrame(f);
      const bytes = r ? r.bytes : concat(f.head, f.raw);
      writeSync(fd, bytes, 0, bytes.length, out);
      out += bytes.length;
    }
    const head = new Uint8Array(16);
    head.set(ff.read(0, 8), 0);
    const dv = new DataView(head.buffer);
    dv.setInt32(8, ff.fileInfoOffset === 0 ? 0 : fileInfoNew, true);
    dv.setInt32(12, ff.spawnGroupsOffset === 0 ? 0 : spawnNew, true);
    writeSync(fd, head, 0, 16, 0);
  } finally {
    closeSync(fd);
    ff.close();
  }
  return { ...scan, outBytes: out };
}

/**
 * Copy a demo frame by frame into `outPath` (must not exist), leaving out frames `skip` names. Header offsets follow
 * the moved FileInfo / SpawnGroups frames. Used for spike variants (e.g. without animation frames) the owner tests by hand.
 */
export function copyCs2DemoWithout(inPath: string, outPath: string, skip: (f: Cs2Frame) => boolean): { written: number; skipped: number; outBytes: number } {
  if (existsSync(outPath)) throw new Error(`${outPath} already exists (SpaceDemo never overwrites)`);
  const ff = new FileFrames(inPath);
  const fd = openSync(outPath, 'wx');
  let out = 16;
  let fileInfoNew = 0;
  let spawnNew = 0;
  let written = 0;
  let skipped = 0;
  try {
    writeSync(fd, new Uint8Array(16), 0, 16, 0);
    for (const f of ff.frames()) {
      if (skip(f)) {
        skipped++;
        continue;
      }
      if (f.offset === ff.fileInfoOffset) fileInfoNew = out;
      if (f.offset === ff.spawnGroupsOffset) spawnNew = out;
      const bytes = concat(f.head, f.raw);
      writeSync(fd, bytes, 0, bytes.length, out);
      out += bytes.length;
      written++;
    }
    const head = new Uint8Array(16);
    head.set(ff.read(0, 8), 0);
    const dv = new DataView(head.buffer);
    dv.setInt32(8, ff.fileInfoOffset === 0 ? 0 : fileInfoNew, true);
    dv.setInt32(12, ff.spawnGroupsOffset === 0 ? 0 : spawnNew, true);
    writeSync(fd, head, 0, 16, 0);
  } finally {
    closeSync(fd);
    ff.close();
  }
  return { written, skipped, outBytes: out };
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const o = new Uint8Array(a.length + b.length);
  o.set(a, 0);
  o.set(b, a.length);
  return o;
}

export { DEM_IS_COMPRESSED };
