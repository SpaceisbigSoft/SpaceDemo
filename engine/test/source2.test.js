// CS2 (Source 2) demo pieces, plan F6: Snappy, netmessage bitstreams, the type-138 rule, frame copy.
import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { snappyCompress, snappyDecompress } from '../src/source2/snappy.js';
import { BitOut, readNetMessages, dropNetMessages } from '../src/source2/netmsg.js';
import { isLegacyRemoveAllDecals, repairCs2Demo, scanCs2Demo, copyCs2DemoWithout } from '../src/source2/repair.js';
import { FileFrames, DemCmd, payloadOf, packetData, parseFileHeader } from '../src/source2/demo.js';
import { varintBytes } from '../src/source2/proto.js';
function ubitvar(w, v) {
    if (v < 16)
        w.write(v, 6);
    else if (v < 256) {
        w.write(0x10 | (v & 15), 6);
        w.write(v >>> 4, 4);
    }
    else {
        w.write(0x20 | (v & 15), 6);
        w.write(v >>> 4, 8);
    }
}
function record(w, type, payload) {
    ubitvar(w, type);
    for (const b of varintBytes(payload.length))
        w.write(b, 8);
    for (const b of payload)
        w.write(b, 8);
}
const LEGACY_138 = [0x08, 0x01, 0x12, 0x04, 0x08, 0xff, 0xff, 0x07];
const pb = (num, bytes) => [...varintBytes(num * 8 + 2), ...varintBytes(bytes.length), ...bytes];
function frame(cmd, tick, payload, compress = false) {
    const stored = compress ? snappyCompress(payload) : payload;
    return [...varintBytes(cmd | (compress ? 64 : 0)), ...varintBytes(tick), ...varintBytes(stored.length), ...stored];
}
describe('snappy', () => {
    it('round-trips text, repeats and random bytes', () => {
        const rnd = Uint8Array.from({ length: 70000 }, (_, i) => (i * 2654435761) >>> 24);
        for (const src of [new TextEncoder().encode('abcabcabcabc hello hello hello '.repeat(500)), rnd, new Uint8Array(0), new Uint8Array(100000)]) {
            expect(Buffer.from(snappyDecompress(snappyCompress(src)))).toEqual(Buffer.from(src));
        }
    });
});
describe('netmessages', () => {
    it('reads records at odd bit offsets and drops only legacy 138s with exact bits kept', () => {
        const w = new BitOut();
        record(w, 4, [1, 2, 3]);
        record(w, 138, LEGACY_138);
        record(w, 55, [9, 9]);
        record(w, 138, [0x08, 0x02]); // not the legacy layout: kept
        const data = w.bytes();
        const { msgs } = readNetMessages(data);
        expect(msgs.map((m) => m.type)).toEqual([4, 138, 55, 138]);
        expect(isLegacyRemoveAllDecals(msgs[1].payload)).toBe(true);
        expect(isLegacyRemoveAllDecals(msgs[3].payload)).toBe(false);
        const out = dropNetMessages(data, msgs, (m) => m.type === 138 && isLegacyRemoveAllDecals(m.payload));
        const again = readNetMessages(out).msgs;
        expect(again.map((m) => m.type)).toEqual([4, 55, 138]);
        expect([...again[1].payload]).toEqual([9, 9]);
    });
});
describe('CS2 demo files', () => {
    it('repairs a tiny demo: drops the legacy 138, keeps the rest, moves the header offsets', () => {
        const w = new BitOut();
        record(w, 4, [7]);
        record(w, 138, LEGACY_138);
        const packet = Uint8Array.from(pb(3, w.bytes()));
        const header = Uint8Array.from([...pb(1, new TextEncoder().encode('PBDEMS2\0')), ...pb(5, new TextEncoder().encode('de_test'))]);
        const body = [...frame(DemCmd.FileHeader, 0, header), ...frame(DemCmd.Packet, 5, packet, true)];
        const fileInfoAt = 16 + body.length;
        body.push(...frame(DemCmd.FileInfo, 5, Uint8Array.from([0x10, 0x05])), ...frame(DemCmd.Stop, 5, new Uint8Array(0)));
        const file = new Uint8Array(16 + body.length);
        file.set(new TextEncoder().encode('PBDEMS2\0'), 0);
        new DataView(file.buffer).setInt32(8, fileInfoAt, true);
        file.set(body, 16);
        const dir = mkdtempSync(join(tmpdir(), 'cs2-'));
        const inPath = join(dir, 'in.dem');
        writeFileSync(inPath, file);
        expect(scanCs2Demo(inPath)).toMatchObject({ droppedMessages: 1, clean: false, cutOff: false });
        const outPath = join(dir, 'out.dem');
        repairCs2Demo(inPath, outPath);
        expect(scanCs2Demo(outPath).clean).toBe(true);
        const ff = new FileFrames(outPath);
        const frames = [...ff.frames()];
        expect(parseFileHeader(payloadOf(frames[0])).mapName).toBe('de_test');
        const pd = packetData(DemCmd.Packet, payloadOf(frames[1]));
        expect(readNetMessages(pd.data).msgs.map((m) => m.type)).toEqual([4]);
        expect(frames.find((f) => f.cmd === DemCmd.FileInfo).offset).toBe(ff.fileInfoOffset);
        ff.close();
        expect(() => repairCs2Demo(inPath, outPath)).toThrow(/already exists/);
        // Frame copy without a kind
        const noPkt = join(dir, 'nopkt.dem');
        expect(copyCs2DemoWithout(inPath, noPkt, (f) => f.cmd === DemCmd.Packet).skipped).toBe(1);
        expect(readFileSync(noPkt).subarray(0, 8).toString('latin1')).toBe('PBDEMS2\0');
    });
});
