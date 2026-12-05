// The netmessage stream inside a CS2 demo packet (CDemoPacket.data), plan F6.
// Facts (unicbm TYPE138 write-up, Source 2 convention; own code): an unaligned bitstream read LSB-first; each record is
//   type: UBitVar (6 bits; if first & 0x30 is 0x10/0x20/0x30, 4/8/28 more bits follow, shifted left by 4)
//   size: an ordinary varint, read 8 bits at a time from the current bit position
//   payload: size bytes, read 8 bits at a time.
// Records continue while more than 8 bits remain.

export class NetMsgError extends Error {}

export class BitIn {
  pos = 0;
  readonly bits: number;
  constructor(readonly b: Uint8Array) {
    this.bits = b.length * 8;
  }
  get left(): number {
    return this.bits - this.pos;
  }
  read(n: number): number {
    if (n > this.left) throw new NetMsgError('bitstream runs past the end');
    let v = 0;
    for (let i = 0; i < n; i++) {
      const bit = (this.b[(this.pos + i) >>> 3] >>> ((this.pos + i) & 7)) & 1;
      v += bit * 2 ** i;
    }
    this.pos += n;
    return v;
  }
  ubitvar(): number {
    const first = this.read(6);
    switch (first & 0x30) {
      case 0x10:
        return (first & 15) | (this.read(4) << 4);
      case 0x20:
        return (first & 15) | (this.read(8) << 4);
      case 0x30:
        return (first & 15) + this.read(28) * 16;
      default:
        return first;
    }
  }
  varint(): number {
    let v = 0;
    let mul = 1;
    for (let i = 0; i < 10; i++) {
      const c = this.read(8);
      v += (c & 0x7f) * mul;
      if (c < 0x80) return v;
      mul *= 128;
    }
    throw new NetMsgError('varint too long');
  }
  bytes(n: number): Uint8Array {
    if (n * 8 > this.left) throw new NetMsgError('message runs past the end of the packet');
    const out = new Uint8Array(n);
    if ((this.pos & 7) === 0) {
      out.set(this.b.subarray(this.pos >>> 3, (this.pos >>> 3) + n));
      this.pos += n * 8;
    } else {
      for (let i = 0; i < n; i++) out[i] = this.read(8);
    }
    return out;
  }
}

export class BitOut {
  private out: number[] = [];
  bits = 0;
  write(v: number, n: number): void {
    for (let i = 0; i < n; i++) {
      const byte = this.bits >>> 3;
      if (byte >= this.out.length) this.out.push(0);
      if (Math.floor(v / 2 ** i) & 1) this.out[byte] |= 1 << (this.bits & 7);
      this.bits++;
    }
  }
  /** Copy bits [from, to) of a source bitstream unchanged. */
  copy(src: Uint8Array, from: number, to: number): void {
    for (let p = from; p < to; ) {
      const n = Math.min(24, to - p);
      let v = 0;
      for (let i = 0; i < n; i++) v |= ((src[(p + i) >>> 3] >>> ((p + i) & 7)) & 1) << i;
      this.write(v >>> 0, n);
      p += n;
    }
  }
  bytes(): Uint8Array {
    return Uint8Array.from(this.out);
  }
}

export interface NetMsg {
  type: number;
  /** Bit range of the whole record (type + size + payload). */
  startBit: number;
  /** Bit just past the type (UBitVar), where the size varint starts. */
  typeEndBit: number;
  endBit: number;
  payload: Uint8Array;
}

/** All records of a packet bitstream, and the bit where parsing stopped (the tail is kept as is when rewriting). */
export function readNetMessages(data: Uint8Array, wantPayload: (type: number) => boolean = () => true): { msgs: NetMsg[]; tailBit: number } {
  const r = new BitIn(data);
  const msgs: NetMsg[] = [];
  const empty = new Uint8Array(0);
  while (r.left > 8) {
    const startBit = r.pos;
    const type = r.ubitvar();
    const typeEndBit = r.pos;
    const size = r.varint();
    let payload = empty;
    if (wantPayload(type)) payload = r.bytes(size);
    else {
      if (size * 8 > r.left) throw new NetMsgError('message runs past the end of the packet');
      r.pos += size * 8;
    }
    msgs.push({ type, startBit, typeEndBit, endBit: r.pos, payload });
  }
  return { msgs, tailBit: r.pos };
}

/**
 * The packet bitstream without the records `drop` says to remove; kept records keep their exact bits. The old tail
 * (fewer than 9 bits after the last record, which nothing reads) becomes zero padding to the next byte, so a reader
 * never finds more than 8 bits left over and tries to read a record out of it.
 */
export function dropNetMessages(data: Uint8Array, msgs: NetMsg[], drop: (m: NetMsg) => boolean): Uint8Array {
  const w = new BitOut();
  for (const m of msgs) if (!drop(m)) w.copy(data, m.startBit, m.endBit);
  return w.bytes();
}

/**
 * The packet bitstream with some records' payloads replaced: `change` returns a new payload (or undefined to keep the
 * record's exact bits). A changed record keeps its original type bits; its size varint and payload are written anew.
 */
export function rewriteNetMessages(data: Uint8Array, msgs: NetMsg[], change: (m: NetMsg) => Uint8Array | undefined): Uint8Array {
  const w = new BitOut();
  for (const m of msgs) {
    const p = change(m);
    if (!p) {
      w.copy(data, m.startBit, m.endBit);
      continue;
    }
    w.copy(data, m.startBit, m.typeEndBit);
    let n = p.length;
    while (n >= 0x80) {
      w.write((n & 0x7f) | 0x80, 8);
      n = Math.floor(n / 128);
    }
    w.write(n, 8);
    for (const b of p) w.write(b, 8);
  }
  return w.bytes();
}
