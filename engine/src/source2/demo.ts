// CS2 (Source 2) demo files: "PBDEMS2\0", two int32 offsets, then frames (plan F6, 2026-12-04).
// Layout (facts from Valve's demo.proto and unicbm's TYPE138 write-up; own code):
//   bytes 0-7   "PBDEMS2\0"
//   bytes 8-11  int32 LE: file offset of the DEM_FileInfo frame (0 when the recording never finished)
//   bytes 12-15 int32 LE: file offset of the DEM_SpawnGroups frame (0 when absent)
//   then frames: [command varint][tick varint][size varint][payload]; command bit 64 = payload is a raw Snappy block.
// Files are 200-400 MB, so frames are read through a small buffered file reader, never all at once.
import { openSync, readSync, closeSync, fstatSync } from 'node:fs';
import { snappyDecompress } from './snappy.js';
import { firstFields, fields, str, f32, type ProtoField } from './proto.js';

export const CS2_MAGIC = 'PBDEMS2\0';
export const DEM_IS_COMPRESSED = 64;

export enum DemCmd {
  Stop = 0,
  FileHeader = 1,
  FileInfo = 2,
  SyncTick = 3,
  SendTables = 4,
  ClassInfo = 5,
  StringTables = 6,
  Packet = 7,
  SignonPacket = 8,
  ConsoleCmd = 9,
  CustomData = 10,
  CustomDataCallbacks = 11,
  UserCmd = 12,
  FullPacket = 13,
  SaveGame = 14,
  SpawnGroups = 15,
  AnimationData = 16,
  AnimationHeader = 17,
  Recovery = 18,
}

export class Cs2DemoError extends Error {}

export interface Cs2Frame {
  /** File offset of the frame's first byte. */
  offset: number;
  /** File offset just past the frame. */
  end: number;
  /** Command without the compressed flag. */
  cmd: number;
  compressed: boolean;
  /** Tick (0xFFFFFFFF = -1 during sign-on is returned as -1). */
  tick: number;
  /** Payload as stored (still compressed when `compressed`). */
  raw: Uint8Array;
  /** Bytes of the frame header ([command][tick][size]) as stored. */
  head: Uint8Array;
}

export function payloadOf(f: Cs2Frame): Uint8Array {
  return f.compressed ? snappyDecompress(f.raw) : f.raw;
}

/** True when the first bytes are a CS2 demo's magic. */
export function isCs2Magic(first8: Uint8Array): boolean {
  if (first8.length < 8) return false;
  for (let i = 0; i < 8; i++) if (first8[i] !== CS2_MAGIC.charCodeAt(i)) return false;
  return true;
}

/** True when the file starts with a CS2 demo's magic (reads 8 bytes; false when it can't be read). */
export function isCs2File(path: string): boolean {
  let fd = -1;
  try {
    fd = openSync(path, 'r');
    const b = Buffer.alloc(8);
    return readSync(fd, b, 0, 8, 0) === 8 && isCs2Magic(b);
  } catch {
    return false;
  } finally {
    if (fd >= 0) closeSync(fd);
  }
}

/** Sequential buffered reader over a file descriptor. */
export class FileFrames {
  private fd: number;
  readonly size: number;
  private buf = Buffer.alloc(0);
  private bufStart = 0;
  readonly fileInfoOffset: number;
  readonly spawnGroupsOffset: number;
  private pos = 16;

  constructor(readonly path: string) {
    this.fd = openSync(path, 'r');
    this.size = fstatSync(this.fd).size;
    const head = this.read(0, 16);
    if (!isCs2Magic(head)) {
      this.close();
      throw new Cs2DemoError('not a CS2 demo (no PBDEMS2 header)');
    }
    const dv = new DataView(head.buffer, head.byteOffset, 16);
    this.fileInfoOffset = dv.getInt32(8, true);
    this.spawnGroupsOffset = dv.getInt32(12, true);
  }

  close(): void {
    if (this.fd >= 0) closeSync(this.fd);
    this.fd = -1;
  }

  /** Bytes [at, at+n) (shorter at the end of the file). */
  read(at: number, n: number): Uint8Array {
    if (at >= this.bufStart && at + n <= this.bufStart + this.buf.length) {
      return this.buf.subarray(at - this.bufStart, at - this.bufStart + n);
    }
    const want = Math.max(n, 1 << 20);
    const b = Buffer.alloc(Math.min(want, Math.max(0, this.size - at)));
    const got = b.length ? readSync(this.fd, b, 0, b.length, at) : 0;
    this.buf = b.subarray(0, got);
    this.bufStart = at;
    return this.buf.subarray(0, Math.min(n, got));
  }

  /** Frame at a file offset, or undefined when the file ends (or is cut) inside it. */
  frameAt(at: number): Cs2Frame | undefined {
    const h = this.read(at, 30);
    let p = 0;
    const vi = (): number | undefined => {
      let v = 0;
      let mul = 1;
      for (let i = 0; i < 10; i++) {
        if (p >= h.length) return undefined;
        const c = h[p++];
        v += (c & 0x7f) * mul;
        if (c < 0x80) return v;
        mul *= 128;
      }
      return undefined;
    };
    const cmdRaw = vi();
    const tickRaw = vi();
    const size = vi();
    if (cmdRaw === undefined || tickRaw === undefined || size === undefined) return undefined;
    const headLen = p;
    const head = Uint8Array.from(h.subarray(0, headLen));
    if (at + headLen + size > this.size) return undefined;
    const raw = Uint8Array.from(this.read(at + headLen, size));
    return {
      offset: at,
      end: at + headLen + size,
      cmd: cmdRaw & ~DEM_IS_COMPRESSED,
      compressed: (cmdRaw & DEM_IS_COMPRESSED) !== 0,
      tick: tickRaw === 0xffffffff ? -1 : tickRaw,
      raw,
      head,
    };
  }

  /** Every frame from the start, in order. Stops quietly where the file is cut off. */
  *frames(): Generator<Cs2Frame> {
    let at = 16;
    while (at < this.size) {
      const f = this.frameAt(at);
      if (!f) return;
      this.pos = f.end;
      yield f;
      at = f.end;
    }
  }

  /** Offset just past the last whole frame read by frames(). */
  get lastEnd(): number {
    return this.pos;
  }
}

export interface Cs2Header {
  stamp?: string;
  patchVersion?: number;
  serverName?: string;
  clientName?: string;
  mapName?: string;
  gameDirectory?: string;
  fullpacketsVersion?: number;
  addons?: string;
  demoVersionName?: string;
  demoVersionGuid?: string;
  buildNum?: number;
  game?: string;
  serverStartTick?: number;
}

export function parseFileHeader(p: Uint8Array): Cs2Header {
  const m = firstFields(p);
  const num = (n: number) => m.get(n)?.value;
  return {
    stamp: str(m.get(1)),
    patchVersion: num(2),
    serverName: str(m.get(3)),
    clientName: str(m.get(4)),
    mapName: str(m.get(5)),
    gameDirectory: str(m.get(6)),
    fullpacketsVersion: num(7),
    addons: str(m.get(10)),
    demoVersionName: str(m.get(11)),
    demoVersionGuid: str(m.get(12)),
    buildNum: num(13),
    game: str(m.get(14)),
    serverStartTick: num(15),
  };
}

export interface Cs2FileInfo {
  playbackTime?: number;
  playbackTicks?: number;
  playbackFrames?: number;
  roundStartTicks: number[];
}

export function parseFileInfo(p: Uint8Array): Cs2FileInfo {
  const m = firstFields(p);
  const rounds: number[] = [];
  const gi = m.get(4)?.bytes;
  if (gi) {
    for (const g of fields(gi)) {
      if (g.num !== 5 || !g.bytes) continue;
      for (const c of fields(g.bytes)) {
        if (c.num !== 1) continue;
        if (c.wire === 0) rounds.push(c.value!);
        else if (c.bytes) packedVarints(c, rounds);
      }
    }
  }
  return { playbackTime: f32(m.get(1)), playbackTicks: m.get(2)?.value, playbackFrames: m.get(3)?.value, roundStartTicks: rounds };
}

function packedVarints(f: ProtoField, out: number[]): void {
  const b = f.bytes!;
  let v = 0;
  let mul = 1;
  for (const c of b) {
    v += (c & 0x7f) * mul;
    if (c < 0x80) {
      out.push(v);
      v = 0;
      mul = 1;
    } else mul *= 128;
  }
}

/** The packet bitstream inside a Packet / SignonPacket / FullPacket payload, with where it sits. */
export function packetData(cmd: number, payload: Uint8Array): { data: Uint8Array; field: ProtoField; outer?: ProtoField } | undefined {
  if (cmd === DemCmd.Packet || cmd === DemCmd.SignonPacket) {
    for (const f of fields(payload)) if (f.num === 3 && f.bytes) return { data: f.bytes, field: f };
    return undefined;
  }
  if (cmd === DemCmd.FullPacket) {
    for (const o of fields(payload)) {
      if (o.num !== 2 || !o.bytes) continue;
      for (const f of fields(o.bytes)) if (f.num === 3 && f.bytes) return { data: f.bytes, field: f, outer: o };
    }
  }
  return undefined;
}
