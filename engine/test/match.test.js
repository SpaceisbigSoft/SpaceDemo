import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readDemo } from '../src/container/read.js';
import { checkMatch, extractMatch } from '../src/match/extract.js';
import { PayloadReader } from '../src/match/payload.js';
import { fixtureDemos } from './fixtures.js';
describe('PayloadReader', () => {
    it('reads little-endian numbers, coords and strings', () => {
        const r = new PayloadReader(new Uint8Array([0xff, 0xff, 0x10, 0x00, 0x41, 0x42, 0x00, 0x2a, 0x00, 0x00, 0x00]));
        expect(r.i16()).toBe(-1);
        expect(r.coord()).toBe(2);
        expect(r.str()).toBe('AB');
        expect(r.i32()).toBe(42);
    });
    it('returns 0 and "" past the end instead of throwing', () => {
        const r = new PayloadReader(new Uint8Array([1]));
        expect(r.u8()).toBe(1);
        expect(r.u8()).toBe(0);
        expect(r.str()).toBe('');
        expect(r.remaining).toBe(0);
    });
});
const demos = fixtureDemos();
describe.skipIf(demos.length === 0)('match data on real demos (CDF_DEMOS)', () => {
    it.each(demos.map((d) => [basename(d), d]))('%s', (_name, path) => {
        const m = extractMatch(readDemo(new Uint8Array(readFileSync(path))));
        const c = checkMatch(m);
        // Kills counted from the kill feed equal the server's own final frags for every player.
        expect(c.fragMismatches).toEqual([]);
        // Rounds won equal the server's team score; HLTV recordings may miss score updates or start mid-match.
        if (m.recording === 'POV')
            expect(c.roundsMatch).toBe(true);
        // Every kill refers to known players.
        const ids = new Set(m.players.map((p) => p.id));
        for (const k of m.kills) {
            expect(ids.has(k.victim)).toBe(true);
            if (k.killer !== null)
                expect(ids.has(k.killer)).toBe(true);
        }
        // Rounds are in order and complete.
        m.rounds.forEach((r, i) => {
            expect(r.number).toBe(i + 1);
            expect(r.end).toBeGreaterThanOrEqual(r.start);
        });
        // Nearly every corpse is matched to its victim.
        if (m.deaths.length > 10)
            expect(m.deaths.filter((d) => d.victim !== undefined).length / m.deaths.length).toBeGreaterThan(0.95);
        // Recorder data only in POV demos.
        expect(m.recorder !== undefined).toBe(m.recording === 'POV');
    });
});
describe.skipIf(demos.length === 0)('position tracks on real demos (plan 2.13)', () => {
    it.each(demos.map((d) => [basename(d), d]))('%s', (_name, path) => {
        const m = extractMatch(readDemo(new Uint8Array(readFileSync(path))), { tracks: true });
        expect(m.tracks).toBeDefined();
        for (const tr of m.tracks) {
            for (let i = 1; i < tr.seen.length; i++)
                expect(tr.seen[i].time).toBeGreaterThanOrEqual(tr.seen[i - 1].time);
            if (m.recording === 'HLTV')
                expect(tr.radar).toEqual([]);
        }
        // Where the track knows a victim's position at the kill, it agrees with the corpse (most within 50 units).
        let known = 0, close = 0;
        for (const d of m.deaths) {
            if (d.victim === undefined)
                continue;
            const k = m.kills.find((x) => x.victim === d.victim && x.time <= d.time && d.time - x.time < 8);
            const pts = m.tracks.find((x) => x.player === d.victim)?.seen.filter((x) => k && x.time <= k.time && k.time - x.time < 1) ?? [];
            const p = pts[pts.length - 1];
            if (!p)
                continue;
            known++;
            if (Math.hypot(p.x - d.position[0], p.y - d.position[1]) < 50)
                close++;
        }
        if (known >= 10)
            expect(close / known).toBeGreaterThan(0.6);
        // Points after a player's death in a round are marked not alive.
        for (const k of m.kills) {
            const tr = m.tracks.find((x) => x.player === k.victim);
            const after = tr?.seen.find((x) => x.time > k.time + 0.5 && x.time < k.time + 3);
            if (after && m.rounds.some((r) => r.number === k.round && (r.end ?? Infinity) > after.time))
                expect(after.alive).toBe(false);
        }
    });
});
describe('kills from the scoreboard when a demo has no DeathMsg (F5, Condition Zero)', () => {
    it('pairs a death with the frag at the same moment; suicides, world kills and resets are read right', async () => {
        const { killsFromScores } = await import('../src/match/extract.js');
        const s = (time, id, frags, deaths) => ({ time, id, frags, deaths });
        const kills = killsFromScores([
            s(1, 1, 0, 0), s(1, 2, 0, 0), s(1, 3, 0, 0),
            s(10, 2, 0, 1), s(10, 1, 1, 0), // 1 kills 2
            s(20, 3, -1, 1), // 3 kills himself
            s(30, 2, 0, 2), // 2 dies to the world (no frag at that moment)
            s(40, 1, 4, 0), // bomb bonus (+3): not a kill
            s(50, 1, 0, 0), s(50, 2, 0, 0), s(50, 3, 0, 0), // restart: everyone back to 0 : 0
            s(60, 3, 0, 1), s(60.2, 2, 1, 0), // 2 kills 3 after the restart
        ], [{ number: 1, start: 0 }, { number: 2, start: 25 }, { number: 1, start: 55 }]);
        expect(kills.map((k) => [k.time, k.round, k.killer, k.victim, k.suicide])).toEqual([
            [10, 1, 1, 2, false], [20, 1, 3, 3, true], [30, 2, null, 2, false], [60, 1, 2, 3, false],
        ]);
        expect(killsFromScores([s(1, 1, 0, 0), s(1, 2, 0, 0), s(5, 2, 0, 1), s(5, 1, 1, 0)], [], 6)).toEqual([]);
    });
});
