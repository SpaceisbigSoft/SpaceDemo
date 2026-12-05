// Raw Snappy blocks (not the framed format), as CS2 demos store compressed frames (plan F6).
// Own code from the public format description (google/snappy format_description.txt).

export class SnappyError extends Error {}

function readVarint32(b: Uint8Array, pos: number): [number, number] {
  let v = 0;
  let shift = 0;
  for (let i = 0; i < 5; i++) {
    if (pos >= b.length) throw new SnappyError('length varint runs past the end');
    const c = b[pos++];
    v += (c & 0x7f) * 2 ** shift;
    if (c < 0x80) return [v, pos];
    shift += 7;
  }
  throw new SnappyError('length varint too long');
}

/** Uncompressed length stored at the start of a raw Snappy block. */
export function snappyLength(src: Uint8Array): number {
  return readVarint32(src, 0)[0];
}

export function snappyDecompress(src: Uint8Array): Uint8Array {
  let [len, p] = readVarint32(src, 0);
  const out = new Uint8Array(len);
  let o = 0;
  while (p < src.length) {
    const tag = src[p++];
    const kind = tag & 3;
    if (kind === 0) {
      let n = tag >>> 2;
      if (n >= 60) {
        const extra = n - 59;
        if (p + extra > src.length) throw new SnappyError('literal length runs past the end');
        n = 0;
        for (let i = 0; i < extra; i++) n |= src[p + i] << (8 * i);
        n >>>= 0;
        p += extra;
      }
      n += 1;
      if (p + n > src.length || o + n > len) throw new SnappyError('literal runs past the end');
      out.set(src.subarray(p, p + n), o);
      p += n;
      o += n;
      continue;
    }
    let length: number;
    let offset: number;
    if (kind === 1) {
      length = ((tag >>> 2) & 7) + 4;
      offset = ((tag >>> 5) << 8) | src[p++];
    } else if (kind === 2) {
      length = (tag >>> 2) + 1;
      offset = src[p] | (src[p + 1] << 8);
      p += 2;
    } else {
      length = (tag >>> 2) + 1;
      offset = (src[p] | (src[p + 1] << 8) | (src[p + 2] << 16) | (src[p + 3] << 24)) >>> 0;
      p += 4;
    }
    if (offset === 0 || offset > o || o + length > len) throw new SnappyError('bad copy');
    for (let i = 0; i < length; i++, o++) out[o] = out[o - offset];
  }
  if (o !== len) throw new SnappyError(`block ends early (${o} of ${len} bytes)`);
  return out;
}

function writeVarint(out: number[], v: number): void {
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v);
}

function emitLiteral(out: number[], src: Uint8Array, start: number, end: number): void {
  while (start < end) {
    const n = Math.min(end - start, 65536);
    const m = n - 1;
    if (m < 60) out.push(m << 2);
    else if (m < 0x100) out.push(60 << 2, m);
    else out.push(61 << 2, m & 0xff, m >>> 8);
    for (let i = start; i < start + n; i++) out.push(src[i]);
    start += n;
  }
}

function emitCopy(out: number[], offset: number, length: number): void {
  while (length > 0) {
    const n = Math.min(length, 64);
    // Never leave a tail shorter than 4 (copy-1 needs >= 4; copy-2 handles 1..64 but keep it simple).
    if (n >= 4 && n <= 11 && offset < 2048) {
      out.push(1 | ((n - 4) << 2) | ((offset >>> 8) << 5), offset & 0xff);
    } else {
      out.push(2 | ((n - 1) << 2), offset & 0xff, (offset >>> 8) & 0xff);
    }
    length -= n;
  }
}

/** Raw Snappy block. A plain greedy matcher (hash of 4 bytes, offsets < 64 KiB): any valid block decodes the same. */
export function snappyCompress(src: Uint8Array): Uint8Array {
  const out: number[] = [];
  writeVarint(out, src.length);
  const table = new Int32Array(1 << 14).fill(-1);
  const hash = (i: number) => (Math.imul(src[i] | (src[i + 1] << 8) | (src[i + 2] << 16) | (src[i + 3] << 24), 0x1e35a7bd) >>> 18);
  let lit = 0;
  let i = 0;
  while (i + 4 <= src.length) {
    const h = hash(i);
    const cand = table[h];
    table[h] = i;
    if (cand >= 0 && i - cand < 65536 && src[cand] === src[i] && src[cand + 1] === src[i + 1] && src[cand + 2] === src[i + 2] && src[cand + 3] === src[i + 3]) {
      emitLiteral(out, src, lit, i);
      let len = 4;
      while (i + len < src.length && src[cand + len] === src[i + len]) len++;
      emitCopy(out, i - cand, len);
      i += len;
      lit = i;
    } else {
      i++;
    }
  }
  emitLiteral(out, src, lit, src.length);
  return Uint8Array.from(out);
}
