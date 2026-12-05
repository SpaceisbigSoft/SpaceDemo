// CS2 builds (plan F6, option A): build table, finding installs and copies, choosing, copying, launching.
import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CS2_STEAM_BUILDS, protocolOfPatch, patchFromProtocol, chooseCs2Build, downloadCommands, readCs2DemoInfo, findCs2Installs, findSteamCs2, findCs2Copies, } from '../src/source2/builds.js';
import { copySteamCs2, importDownloadedBuild, depotFolder, skipInCopy } from '../src/source2/copies.js';
import { planCs2Launch, launchCs2, cs2Args } from '../src/source2/launch.js';
import { varintBytes } from '../src/source2/proto.js';
const tmp = () => mkdtempSync(join(tmpdir(), 'cs2b-'));
function fakeCs2(dir, patch) {
    mkdirSync(join(dir, 'game', 'bin', 'win64'), { recursive: true });
    mkdirSync(join(dir, 'game', 'csgo'), { recursive: true });
    writeFileSync(join(dir, 'game', 'bin', 'win64', 'cs2.exe'), 'exe');
    writeFileSync(join(dir, 'game', 'csgo', 'steam.inf'), `ClientVersion=1\r\nPatchVersion=${patch}\r\nProductName=cs2\r\n`);
    writeFileSync(join(dir, 'game', 'csgo', 'pak01_000.vpk'), 'pak');
}
function fakeLibrary(lib, patch, betaKey = 'public', flags = 4) {
    mkdirSync(join(lib, 'steamapps'), { recursive: true });
    writeFileSync(join(lib, 'steamapps', 'appmanifest_730.acf'), `"AppState"\n{\n\t"appid"\t\t"730"\n\t"installdir"\t\t"Counter-Strike Global Offensive"\n\t"StateFlags"\t\t"${flags}"\n\t"UserConfig"\n\t{\n\t\t"BetaKey"\t\t"${betaKey}"\n\t}\n}\n`);
    fakeCs2(join(lib, 'steamapps', 'common', 'Counter-Strike Global Offensive'), patch);
}
const pbStr = (num, s) => { const b = [...Buffer.from(s, 'utf8')]; return [...varintBytes(num * 8 + 2), ...varintBytes(b.length), ...b]; };
const pbInt = (num, v) => [...varintBytes(num * 8), ...varintBytes(v)];
const pbF32 = (num, v) => { const b = Buffer.alloc(4); b.writeFloatLE(v); return [...varintBytes(num * 8 + 5), ...b]; };
function fakeDemo(file, protocol, build, map, seconds) {
    const header = [...pbStr(1, 'PBDEMS2'), ...pbInt(2, protocol), ...pbStr(5, map), ...pbInt(13, build)];
    const frame = (cmd, p) => [...varintBytes(cmd), ...varintBytes(0), ...varintBytes(p.length), ...p];
    const f1 = frame(1, header);
    const f2 = seconds === undefined ? [] : frame(2, pbF32(1, seconds));
    const out = Buffer.alloc(16);
    out.write('PBDEMS2\0', 0, 'latin1');
    out.writeInt32LE(seconds === undefined ? 0 : 16 + f1.length, 8);
    writeFileSync(file, Buffer.concat([out, Buffer.from(f1), Buffer.from(f2), Buffer.from(frame(0, []))]));
}
const inst = (kind, patch) => ({ dir: `/x/${patch}`, kind, patch, protocol: protocolOfPatch(patch), csgoDir: `/x/${patch}/game/csgo`, exe: `/x/${patch}/game/bin/win64/cs2.exe` });
describe('CS2 build numbers', () => {
    it('protocol = patch version without dots, and back', () => {
        expect(protocolOfPatch('1.40.8.8')).toBe(14088);
        expect(protocolOfPatch('1.41.4.1')).toBe(14141);
        expect(protocolOfPatch('1.42.0.1')).toBe(14201);
        expect(protocolOfPatch('public')).toBeUndefined();
        expect(patchFromProtocol(14088)).toBe('1.40.8.8');
        expect(patchFromProtocol(14126)).toBe('1.41.2.6');
        for (const b of CS2_STEAM_BUILDS)
            expect(protocolOfPatch(b.patch)).toBe(b.protocol);
    });
    it('download_depot lines for 1.40.8.8', () => {
        expect(downloadCommands(CS2_STEAM_BUILDS[0])).toEqual([
            'download_depot 730 2347770 5023020258185551340',
            'download_depot 730 2347771 366892905078765270',
            'download_depot 730 2347774 2710000399235967142',
        ]);
        expect(downloadCommands(CS2_STEAM_BUILDS[2])).toEqual([]);
    });
});
describe('choosing the build for a demo', () => {
    const steamToday = inst('steam', '1.42.0.1');
    const copy1408 = inst('copy', '1.40.8.8');
    it('owner\'s inferno (14088, build 10477) plays in the 1.40.8.8 copy, exactly', () => {
        const c = chooseCs2Build({ protocol: 14088, gameBuild: 10477 }, [steamToday, copy1408]);
        expect(c).toMatchObject({ kind: 'play', exact: true, install: { patch: '1.40.8.8', kind: 'copy' } });
    });
    it('owner\'s nuke (14126, build 10603) needs 1.41.2.9 (same game build), missing here', () => {
        const c = chooseCs2Build({ protocol: 14126, gameBuild: 10603 }, [steamToday, copy1408]);
        expect(c).toMatchObject({ kind: 'missing', build: { patch: '1.41.2.9' } });
        expect(c.kind === 'missing' && c.note).toBeUndefined();
    });
    it('a build Steam doesn\'t offer → the nearest newer one, with a note', () => {
        const c = chooseCs2Build({ protocol: 14135 }, [steamToday, copy1408, inst('copy', '1.41.4.1')]);
        expect(c).toMatchObject({ kind: 'play', exact: false, install: { patch: '1.41.4.1' } });
        expect(c.kind === 'play' && c.note).toMatch(/1\.41\.3\.5.*1\.41\.4\.1/);
    });
    it('today\'s demo plays in Steam\'s normal CS2', () => {
        expect(chooseCs2Build({ protocol: 14201 }, [steamToday, copy1408])).toMatchObject({ kind: 'play', exact: true, install: { kind: 'steam' } });
    });
    it('Steam\'s CS2 switched to an old build counts for that build', () => {
        expect(chooseCs2Build({ protocol: 14141 }, [inst('steam', '1.41.4.1')])).toMatchObject({ kind: 'play', install: { kind: 'steam' } });
    });
    it('newer than the list: today\'s CS2 if it is new enough, else "too new"', () => {
        expect(chooseCs2Build({ protocol: 14215 }, [inst('steam', '1.42.1.5')])).toMatchObject({ kind: 'play', exact: true });
        expect(chooseCs2Build({ protocol: 14215 }, [steamToday])).toEqual({ kind: 'too-new', protocol: 14215 });
    });
    it('older than every offered build → the oldest, with a warning', () => {
        const c = chooseCs2Build({ protocol: 14020 }, [copy1408]);
        expect(c).toMatchObject({ kind: 'play', exact: false });
        expect(c.kind === 'play' && c.note).toMatch(/older than every/);
    });
    it('no protocol → unknown', () => {
        expect(chooseCs2Build({}, [steamToday]).kind).toBe('unknown');
    });
});
describe('finding CS2 on this PC', () => {
    it('Steam\'s CS2 from appmanifest_730.acf, and copies in the builds folder', () => {
        const root = tmp();
        const lib = join(root, 'lib'), builds = join(root, 'builds');
        fakeLibrary(lib, '1.42.0.1');
        fakeCs2(join(builds, '1.40.8.8'), '1.40.8.8');
        mkdirSync(join(builds, '1.41.4.1.partial'), { recursive: true }); // unfinished: not a build
        mkdirSync(join(builds, 'notes'), { recursive: true });
        const all = findCs2Installs([join(root, 'nolib'), lib], builds);
        expect(all.map((i) => [i.kind, i.patch, i.protocol])).toEqual([['steam', '1.42.0.1', 14201], ['copy', '1.40.8.8', 14088]]);
        expect(all[0]).toMatchObject({ betaKey: 'public', updatePending: false });
        expect(findCs2Copies(join(root, 'none'))).toEqual([]);
    });
    it('a waiting Steam update shows as updatePending; the files on disk decide the version', () => {
        const lib = join(tmp(), 'lib');
        fakeLibrary(lib, '1.40.8.8', 'public', 1030);
        expect(findSteamCs2([lib])).toMatchObject({ patch: '1.40.8.8', betaKey: 'public', updatePending: true });
    });
});
describe('reading a CS2 demo\'s version', () => {
    it('protocol, game build, map and length', () => {
        const f = join(tmp(), 'a.dem');
        fakeDemo(f, 14088, 10477, 'de_inferno', 2345.5);
        expect(readCs2DemoInfo(f)).toMatchObject({ protocol: 14088, gameBuild: 10477, map: 'de_inferno', seconds: 2345.5 });
        const g = join(tmp(), 'b.dem');
        fakeDemo(g, 14126, 10603, 'de_nuke');
        expect(readCs2DemoInfo(g)).toMatchObject({ protocol: 14126, gameBuild: 10603, map: 'de_nuke' });
        expect(readCs2DemoInfo(g).seconds).toBeUndefined();
    });
});
describe('making a build copy', () => {
    it('copies Steam\'s CS2, leaving out crash dumps, logs and demo folders', async () => {
        const root = tmp();
        const lib = join(root, 'lib'), builds = join(root, 'builds');
        fakeLibrary(lib, '1.41.4.1');
        const src = join(lib, 'steamapps', 'common', 'Counter-Strike Global Offensive');
        writeFileSync(join(src, 'game', 'bin', 'win64', 'cs2_crash.mdmp'), 'x');
        writeFileSync(join(src, 'game', 'csgo', 'console.log'), 'x');
        mkdirSync(join(src, 'game', 'csgo', 'spacedemo_test'));
        writeFileSync(join(src, 'game', 'csgo', 'spacedemo_test', 't.dem'), 'x');
        const steam = findSteamCs2([lib]);
        const r = await copySteamCs2(steam, builds);
        expect(r.ok).toBe(true);
        expect(r.install).toMatchObject({ kind: 'copy', patch: '1.41.4.1' });
        const to = join(builds, '1.41.4.1');
        expect(readFileSync(join(to, 'game', 'csgo', 'pak01_000.vpk'), 'utf8')).toBe('pak');
        expect(existsSync(join(to, 'game', 'bin', 'win64', 'cs2_crash.mdmp'))).toBe(false);
        expect(existsSync(join(to, 'game', 'csgo', 'console.log'))).toBe(false);
        expect(existsSync(join(to, 'game', 'csgo', 'spacedemo_test'))).toBe(false);
        expect((await copySteamCs2(steam, builds)).message).toMatch(/already exists/);
        expect(skipInCopy('game\\csgo\\cdf_test\\x.dem')).toBe(true);
    });
    it('refuses while a Steam update is waiting', async () => {
        const lib = join(tmp(), 'lib');
        fakeLibrary(lib, '1.40.8.8', 'public', 1030);
        expect((await copySteamCs2(findSteamCs2([lib]), join(tmp(), 'b'))).ok).toBe(false);
    });
    it('merges download_depot folders into a build copy', async () => {
        const steamDir = tmp(), builds = join(tmp(), 'builds');
        const b = CS2_STEAM_BUILDS[0];
        const [content, bins, extra] = b.depots.map((d) => depotFolder(steamDir, d.depot));
        mkdirSync(join(content, 'game', 'csgo'), { recursive: true });
        writeFileSync(join(content, 'game', 'csgo', 'steam.inf'), 'PatchVersion=1.40.8.8\n');
        mkdirSync(join(bins, 'game', 'bin', 'win64'), { recursive: true });
        expect((await importDownloadedBuild(steamDir, b, builds)).message).toMatch(/hasn't finished/);
        mkdirSync(extra, { recursive: true });
        writeFileSync(join(bins, 'game', 'bin', 'win64', 'cs2.exe'), 'exe');
        const r = await importDownloadedBuild(steamDir, b, builds);
        expect(r.ok).toBe(true);
        expect(r.install).toMatchObject({ patch: '1.40.8.8', protocol: 14088 });
        expect(existsSync(join(content, 'game', 'csgo', 'steam.inf'))).toBe(true); // Steam's folders are left alone
    });
});
describe('launching', () => {
    it('a copy starts its own cs2.exe; Steam\'s CS2 starts through Steam; always -insecure', () => {
        expect(cs2Args(inst('copy', '1.40.8.8'), 'cdf_test/a')).toEqual(['-insecure', '-condebug', '+playdemo', 'cdf_test/a']);
        expect(cs2Args(inst('steam', '1.42.0.1'), 'cdf_test/a')).toEqual(['-applaunch', '730', '-insecure', '-condebug', '+playdemo', 'cdf_test/a']);
        expect(() => cs2Args(inst('copy', '1.40.8.8'), 'a b')).toThrow();
    });
    it('copies the demo into csgo\\cdf_test, reuses an identical copy, and cleans up after', () => {
        const root = tmp();
        fakeCs2(join(root, '1.40.8.8'), '1.40.8.8');
        const install = findCs2Copies(root)[0];
        const demo = join(tmp(), 'FACEIT inferno (old).dem');
        fakeDemo(demo, 14088, 10477, 'de_inferno', 10);
        const plan = planCs2Launch(demo, install, undefined);
        expect(plan.problems).toEqual([]);
        expect(plan.gamePath).toBe('cdf_test/FACEIT_inferno_old');
        expect(plan.exe).toBe(install.exe);
        const started = [];
        const r = launchCs2(plan, { running: () => false, start: (...a) => started.push(a) });
        expect(r.started).toBe(true);
        expect(started).toHaveLength(1);
        expect(readFileSync(plan.target)).toEqual(readFileSync(demo));
        expect(planCs2Launch(demo, install, undefined).copyNeeded).toBe(false);
        expect(launchCs2(plan, { running: () => true }).started).toBe(false);
        const steamPlan = planCs2Launch(demo, { ...install, kind: 'steam' }, undefined);
        expect(steamPlan.problems.join()).toMatch(/Steam wasn't found/);
    });
});
