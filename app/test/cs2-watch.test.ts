// F6 option A in the app: CS2 demos in the library and the Watch dialog's one-click path, with stand-in CS2 folders
// (Steam's CS2 on today's version, a 1.40.8.8 copy beside it) and starting replaced by a recorder. Nothing starts a game.
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FixedStore } from '../main/fixed-store.js';
import { LibraryService } from '../main/library-service.js';
import { directReader } from '../main/reader.js';
import { WatchService, defaultCs2BuildsFolder } from '../main/watch-service.js';
import { FixService } from '../main/fix-service.js';
import type { FindResult } from '../../engine/src/launch/steam.js';
import { varintBytes } from '../../engine/src/source2/proto.js';
import type { WatchProgress } from '../shared/api.js';

const tmp = () => mkdtempSync(join(tmpdir(), 'sd-cs2-'));

function fakeCs2(dir: string, patch: string): void {
  mkdirSync(join(dir, 'game', 'bin', 'win64'), { recursive: true });
  mkdirSync(join(dir, 'game', 'csgo'), { recursive: true });
  writeFileSync(join(dir, 'game', 'bin', 'win64', 'cs2.exe'), 'exe');
  writeFileSync(join(dir, 'game', 'csgo', 'steam.inf'), `PatchVersion=${patch}\r\n`);
}
function fakeSteamCs2(lib: string, patch: string): string {
  mkdirSync(join(lib, 'steamapps'), { recursive: true });
  writeFileSync(join(lib, 'steamapps', 'appmanifest_730.acf'), '"AppState"\n{\n\t"installdir"\t\t"Counter-Strike Global Offensive"\n\t"StateFlags"\t\t"4"\n}\n');
  const dir = join(lib, 'steamapps', 'common', 'Counter-Strike Global Offensive');
  fakeCs2(dir, patch);
  return dir;
}
const pbStr = (num: number, s: string) => { const b = [...Buffer.from(s, 'utf8')]; return [...varintBytes(num * 8 + 2), ...varintBytes(b.length), ...b]; };
const pbInt = (num: number, v: number) => [...varintBytes(num * 8), ...varintBytes(v)];
function fakeDemo(file: string, protocol: number, build: number, map: string): void {
  const header = [...pbStr(1, 'PBDEMS2'), ...pbInt(2, protocol), ...pbStr(4, 'SourceTV Demo'), ...pbStr(5, map), ...pbInt(13, build)];
  const frame = (cmd: number, p: number[]) => [...varintBytes(cmd), ...varintBytes(0), ...varintBytes(p.length), ...p];
  const head = Buffer.alloc(16);
  head.write('PBDEMS2\0', 0, 'latin1');
  writeFileSync(file, Buffer.concat([head, Buffer.from(frame(1, header)), Buffer.from(frame(0, []))]));
}

describe('CS2 demos: library and Watch (option A)', () => {
  it('reads CS2 demos, plays one in its version copy, and adds a missing version from Steam\'s CS2', async () => {
    const root = tmp();
    const lib = join(root, 'SteamLibrary');
    const steamCs2 = fakeSteamCs2(lib, '1.42.0.1');
    const builds = join(root, 'SpaceDemo CS2 builds');
    fakeCs2(join(builds, '1.40.8.8'), '1.40.8.8');
    const demos = join(root, 'demos');
    mkdirSync(demos);
    fakeDemo(join(demos, 'inferno.dem'), 14088, 10477, 'de_inferno');
    fakeDemo(join(demos, 'nuke.dem'), 14126, 10603, 'de_nuke');

    const data = tmp();
    const fixed = new FixedStore(join(data, 'fixed.json'));
    const reader = directReader();
    const library = new LibraryService({
      cacheFile: join(data, 'cache.json'), reader, roots: () => [demos], mapFolders: () => [], gameDir: () => undefined,
      onChange: () => {}, throttleMs: 0, fixedCopy: (k, s) => fixed.get(k, s)?.output,
    });
    await library.refresh();
    const rows = library.state().demos;
    const inferno = rows.find((d) => d.name === 'inferno')!;
    const nuke = rows.find((d) => d.name === 'nuke')!;
    expect(inferno).toMatchObject({ status: 'plays', info: { gameDir: 'csgo', map: 'de_inferno', recording: 'HLTV', cs2: { protocol: 14088, build: '1.40.8.8' } } });
    expect(nuke.info?.cs2?.build).toBe('1.41.2.9');

    const findRaw = (): FindResult => ({ steam: { dir: join(root, 'Steam'), exe: join(root, 'Steam', 'steam.exe'), source: 'manual' }, libraries: [lib], problems: [], notes: [] } as unknown as FindResult);
    const started: { exe: string; args: string[]; cwd?: string }[] = [];
    const progress: WatchProgress[] = [];
    const fixer = new FixService({ library, reader, fixed, gameDir: () => undefined, outputFolder: () => join(root, 'out'), helperExe: '/none.exe', onChange: () => {} });
    const watch = new WatchService({
      library, fixed, fixer, findGame: findRaw, outputFolder: () => join(root, 'out'), onProgress: (p) => progress.push(p),
      cs2BuildsFolder: () => builds, steamLibraries: () => [lib], cs2Running: () => false,
      startCs2: (exe, args, cwd) => started.push({ exe, args, cwd }), noWait: true,
    });

    // inferno: one click, in the 1.40.8.8 copy.
    const i1 = watch.info(inferno.key);
    expect(i1).toMatchObject({ problems: [], gameName: 'CS2 1.40.8.8', cs2: { build: '1.40.8.8', exact: true, playsIn: join(builds, '1.40.8.8') } });
    const p1 = await watch.watch(inferno.key);
    expect(p1.stage).toBe('playing');
    expect(started[0].exe).toBe(join(builds, '1.40.8.8', 'game', 'bin', 'win64', 'cs2.exe'));
    expect(started[0].args).toEqual(['-insecure', '-console', '-condebug', '+playdemo', 'cdf_test/inferno']);
    expect(existsSync(join(builds, '1.40.8.8', 'game', 'csgo', 'cdf_test', 'inferno.dem'))).toBe(true);

    // nuke: 1.41.2.9 isn't here: the setup steps, and Add can't run yet.
    const i2 = watch.info(nuke.key);
    expect(i2).toMatchObject({ cs2: { build: '1.41.2.9', setup: { folder: join(builds, '1.41.2.9'), steamIsOnIt: false, downloaded: false, commands: [] } } });
    expect(!('error' in i2) && i2.problems.join()).toMatch(/needs CS2 1\.41\.2\.9/);
    expect((await watch.addCs2Build(nuke.key)).stage).toBe('error');

    // The person switches Steam's CS2 to 1.41.2.9 once: Add copies it; then nuke plays in the copy.
    writeFileSync(join(steamCs2, 'game', 'csgo', 'steam.inf'), 'PatchVersion=1.41.2.9\r\n');
    expect(watch.info(nuke.key)).toMatchObject({ problems: [], cs2: { playsIn: "Steam's CS2", setup: { steamIsOnIt: true } } });
    const add = await watch.addCs2Build(nuke.key);
    expect(add.stage).toBe('done');
    expect(add.message).toMatch(/switch Steam's CS2 back/);
    writeFileSync(join(steamCs2, 'game', 'csgo', 'steam.inf'), 'PatchVersion=1.42.0.1\r\n');
    expect(watch.info(nuke.key)).toMatchObject({ problems: [], cs2: { build: '1.41.2.9', playsIn: join(builds, '1.41.2.9') } });
    expect(!('error' in watch.info(nuke.key)) && (watch.info(nuke.key) as { cs2?: { setup?: unknown } }).cs2?.setup).toBeUndefined();
    // Today's demo would play in Steam's CS2 without any offer.
    expect(watch.info(inferno.key)).toMatchObject({ cs2: { playsIn: join(builds, '1.40.8.8') } });
  });

  it.skipIf(process.platform !== 'win32')('copies go next to the Steam library that holds CS2 (Windows paths)', () => {
    expect(defaultCs2BuildsFolder('D:\\SteamLibrary\\steamapps\\common\\Counter-Strike Global Offensive', 'C:\\Program Files (x86)\\Steam')).toBe('D:\\SpaceDemo CS2 builds');
  });
  it('copies go next to the Steam library that holds CS2', () => {
    expect(defaultCs2BuildsFolder(join('/', 'lib', 'cs2'), undefined)).toBe(join('/', 'SpaceDemo CS2 builds'));
    expect(defaultCs2BuildsFolder(undefined, undefined)).toBeUndefined();
  });
});
