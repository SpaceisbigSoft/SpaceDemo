// Minimal protobuf wire-format reader/writer for the few CS2 demo messages SpaceDemo needs (plan F6).
// Own code; field numbers come from Valve's demo.proto (SteamDatabase/GameTracking-CS2, facts only).

export class ProtoError extends Error {}

export interface ProtoField {
  num: number;
  /** 0 varint, 1 fixed64, 2 length-delimited, 5 fixed32. */
  wire: number;
  /** Varint / fixed values (as numbers; 64-bit ones may lose precision above 2^53). */
  value?: number;
  /** Bytes of a length-delimited field (a view into the source). */
  bytes?: Uint8Array;
  /** Byte range of the whole field (key included) in the source. */
  start: number;
  end: number;
}

export function readVarint(b: Uint8Array, pos: number): [number, number] {
  let v = 0;
  let mul = 1;
  for (let i = 0; i < 10; i++) {
    if (pos >= b.length) throw new ProtoError('varint runs past the end');
    const c = b[pos++];
    v += (c & 0x7f) * mul;
    if (c < 0x80) return [v, pos];
    mul *= 128;
  }
  throw new ProtoError('varint too long');
}

export function* fields(b: Uint8Array): Generator<ProtoField> {
  let p = 0;
  while (p < b.length) {
    const start = p;
    const [key, p1] = readVarint(b, p);
    p = p1;
    const num = Math.floor(key / 8);
    const wire = key & 7;
    if (num === 0) throw new ProtoError('field number 0');
    if (wire === 0) {
      const [v, p2] = readVarint(b, p);
      p = p2;
      yield { num, wire, value: v, start, end: p };
    } else if (wire === 2) {
      const [n, p2] = readVarint(b, p);
      if (p2 + n > b.length) throw new ProtoError(`field ${num} runs past the end`);
      yield { num, wire, bytes: b.subarray(p2, p2 + n), start, end: p2 + n };
      p = p2 + n;
    } else if (wire === 5) {
      if (p + 4 > b.length) throw new ProtoError('fixed32 runs past the end');
      const dv = new DataView(b.buffer, b.byteOffset + p, 4);
      yield { num, wire, value: dv.getUint32(0, true), bytes: b.subarray(p, p + 4), start, end: p + 4 };
      p += 4;
    } else if (wire === 1) {
      if (p + 8 > b.length) throw new ProtoError('fixed64 runs past the end');
      const dv = new DataView(b.buffer, b.byteOffset + p, 8);
      yield { num, wire, value: Number(dv.getBigUint64(0, true)), bytes: b.subarray(p, p + 8), start, end: p + 8 };
      p += 8;
    } else {
      throw new ProtoError(`unsupported wire type ${wire} (field ${num})`);
    }
  }
}

const utf8 = new TextDecoder('utf-8', { fatal: false });
export const str = (f: ProtoField | undefined) => (f?.bytes ? utf8.decode(f.bytes) : undefined);
export const f32 = (f: ProtoField | undefined) =>
  f?.bytes && f.wire === 5 ? new DataView(f.bytes.buffer, f.bytes.byteOffset, 4).getFloat32(0, true) : undefined;

/** First occurrence of each field number (repeated fields: use fields() directly). */
export function firstFields(b: Uint8Array): Map<number, ProtoField> {
  const m = new Map<number, ProtoField>();
  for (const f of fields(b)) if (!m.has(f.num)) m.set(f.num, f);
  return m;
}

export function varintBytes(v: number): number[] {
  const out: number[] = [];
  while (v >= 0x80) {
    out.push((v % 128) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return out;
}

/**
 * Rebuild a message with one length-delimited field's bytes replaced; every other field keeps its exact bytes.
 */
export function replaceBytesField(b: Uint8Array, field: ProtoField, newBytes: Uint8Array): Uint8Array {
  const key = varintBytes(field.num * 8 + 2);
  const len = varintBytes(newBytes.length);
  const out = new Uint8Array(field.start + key.length + len.length + newBytes.length + (b.length - field.end));
  out.set(b.subarray(0, field.start), 0);
  let o = field.start;
  out.set(key, o);
  o += key.length;
  out.set(len, o);
  o += len.length;
  out.set(newBytes, o);
  o += newBytes.length;
  out.set(b.subarray(field.end), o);
  return out;
}

/** Rebuild a message with the first varint field `num` set to `value` (added at the end if missing). */
export function setVarintField(b: Uint8Array, num: number, value: number): Uint8Array {
  const key = varintBytes(num * 8);
  const val = varintBytes(value);
  for (const f of fields(b)) {
    if (f.num !== num || f.wire !== 0) continue;
    const out = new Uint8Array(f.start + key.length + val.length + (b.length - f.end));
    out.set(b.subarray(0, f.start), 0);
    out.set(key, f.start);
    out.set(val, f.start + key.length);
    out.set(b.subarray(f.end), f.start + key.length + val.length);
    return out;
  }
  const out = new Uint8Array(b.length + key.length + val.length);
  out.set(b, 0);
  out.set(key, b.length);
  out.set(val, b.length + key.length);
  return out;
}
