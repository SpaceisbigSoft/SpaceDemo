// Watch from the app (plan 4.5): fix the demo if it needs it (a new fixed copy; the original is only read), then start
// CS 1.6 through Steam with the 3.2 launcher (-insecure, copy in cstrike\cdf_test) and remove that copy when the game
// closes (3.5). Anti-cheat rule: nothing here touches the game's memory or its own files.
import { existsSync } from 'node:fs';
import { join, parse } from 'node:path';
import { CS2_STEAM_BUILDS, chooseCs2Build, downloadCommands, findCs2Installs, findSteamCs2, type Cs2Install, type Cs2SteamBuild } from '../../engine/src/source2/builds.js';
import { copySteamCs2, depotFolder, importDownloadedBuild } from '../../engine/src/source2/copies.js';
import { isCs2Running, launchCs2, planCs2Launch } from '../../engine/src/source2/launch.js';
import { steamLibraries } from '../../engine/src/launch/steam.js';
import { cleanupCopies, waitForGameClose } from '../../engine/src/launch/cleanup.js';
import { isGameRunning, launch, planLaunch, type LaunchPlan } from '../../engine/src/launch/launch.js';
import type { FindResult } from '../../engine/src/launch/steam.js';
import { installOldMap, planOldMap } from '../../engine/src/launch/old-maps.js';
import type { Cs2WatchInfo, WatchInfo, WatchProgress } from '../shared/api.js';
import { fixedOutputPath, type FixedStore } from './fixed-store.js';
import type { FixService } from './fix-service.js';
import type { LibraryService } from './library-service.js';

export interface WatchDeps {
  library: LibraryService;
  fixed: FixedStore;
  fixer: FixService;
  findGame: () => FindResult;
  /** 0.8: Settings → Old map versions (to put a removed old map back). */
  mapFolders?: () => string[];
  outputFolder: () => string;
  onProgress: (p: WatchProgress) => void;
  /** Replaceable in tests: starting Steam, checking whether the game runs, waiting. */
  start?: (exe: string, args: string[]) => void;
  gameRunning?: () => boolean;
  sleep?: (ms: number) => Promise<void>;
  /** Don't wait for the game to close (tests). */
  noWait?: boolean;
  /** F6: the folder with CS2 version copies (undefined = <drive of Steam's CS2>\SpaceDemo CS2 builds). */
  cs2BuildsFolder?: () => string | undefined;
  /** F6, replaceable in tests: Steam's library folders, starting a copy's cs2.exe, whether CS2 runs. */
  steamLibraries?: (steamDir: string) => string[];
  startCs2?: (exe: string, args: string[], cwd?: string) => void;
  cs2Running?: () => boolean;
}

/** How the Watch dialog names Steam's own CS2 (whatever version Steam has it on). */
export const STEAM_CS2 = "Steam's CS2";

/** Default place for CS2 version copies: next to the Steam library that holds CS2 (owner's PC: D:\SpaceDemo CS2 builds). */
export function defaultCs2BuildsFolder(steamCs2Dir: string | undefined, steamDir: string | undefined): string | undefined {
  const base = steamCs2Dir ?? steamDir;
  return base ? join(parse(base).root, 'SpaceDemo CS2 builds') : undefined;
}

export class WatchService {
  private busy = false;

  constructor(private readonly d: WatchDeps) {}

  /** F6: Steam's CS2, the copies, and where copies go. */
  private cs2Place(): { installs: Cs2Install[]; folder?: string; steamExe?: string; steamDir?: string } {
    const found = this.d.findGame();
    const libs = found.steam ? (this.d.steamLibraries ?? steamLibraries)(found.steam.dir) : [];
    const steamCs2 = findSteamCs2(libs);
    const folder = this.d.cs2BuildsFolder?.() ?? defaultCs2BuildsFolder(steamCs2?.dir, found.steam?.dir);
    return { installs: findCs2Installs(libs, folder), folder, steamExe: found.steam?.exe, steamDir: found.steam?.dir };
  }

  /** F6: which CS2 plays a CS2 demo, or the one-time steps to add the version it needs. */
  private cs2Info(protocol: number, gameBuild: number | undefined): { cs2?: Cs2WatchInfo; problems: string[]; warnings: string[]; install?: Cs2Install; build?: Cs2SteamBuild } {
    const place = this.cs2Place();
    const steam = place.installs.find((x) => x.kind === 'steam');
    const c = chooseCs2Build({ protocol, gameBuild }, place.installs);
    const problems: string[] = [];
    const warnings: string[] = [];
    if (!place.steamExe) problems.push('Steam wasn\'t found.');
    if (c.kind === 'unknown') return { problems: [...problems, c.reason], warnings };
    if (c.kind === 'too-new') {
      return { problems: [...problems, `This demo is from a newer CS2 (protocol ${c.protocol}) than ${steam ? `yours (${steam.patch})` : 'any CS2 on this PC'}. Update CS2 in Steam.`], warnings };
    }
    if (c.note) warnings.push(c.note);
    const setupFor = (b: Cs2SteamBuild) => ({
      folder: place.folder ? join(place.folder, b.patch) : '',
      steamIsOnIt: !!steam && steam.patch === b.patch && !steam.updatePending,
      steamPatch: steam?.patch,
      steamUpdating: steam?.updatePending,
      checkedAt: Date.now(),
      commands: downloadCommands(b),
      downloaded: !!place.steamDir && !!b.depots?.length && b.depots.every((d) => existsSync(depotFolder(place.steamDir!, d.depot))),
    });
    if (c.kind === 'play') {
      const where = c.install.kind === 'steam' ? STEAM_CS2 : c.install.dir;
      // Steam's CS2 switched to an older version plays it now; offer to keep that version as a copy, so Steam can go back.
      const latest = Math.max(...CS2_STEAM_BUILDS.map((x) => x.protocol));
      const offer = c.install.kind === 'steam' && c.build && c.build.protocol < latest && place.folder ? setupFor(c.build) : undefined;
      return { cs2: { build: c.install.patch ?? c.build?.patch ?? '?', playsIn: where, exact: c.exact, note: c.note, setup: offer }, problems, warnings, install: c.install, build: c.build };
    }
    const b = c.build;
    const setup = setupFor(b);
    if (!place.folder) problems.push('There is no folder for CS2 version copies (Steam\'s CS2 wasn\'t found).');
    problems.push(`This demo needs CS2 ${b.patch}, which isn't on this PC yet. Add it once with the steps above; after that, Watch plays it with one click.`);
    return { cs2: { build: b.patch, exact: true, note: c.note, setup }, problems, warnings, build: b };
  }

  info(key: string): WatchInfo | { error: string } {
    const row = this.d.library.row(key);
    if (!row) return { error: "This demo isn't in the library any more." };
    const { demo } = row;
    const i = demo.info;
    if (!i) return { error: demo.error ?? 'This demo is still being read.' };
    if (i.cs2) {
      if (row.candidate.zipEntry) return { error: 'This CS2 demo is inside a zip. Unpack it first (CS2 demos are played from a loose file).' };
      const c = this.cs2Info(i.cs2.protocol, i.cs2.gameBuild);
      return { key, name: demo.name, mode: 'playdemo', maps: i.maps, gameName: c.cs2 ? `CS2 ${c.cs2.build}` : 'CS2', needsFix: false, problems: c.problems, warnings: c.warnings, cs2: c.cs2 };
    }
    const problems: string[] = [];
    const warnings: string[] = [];
    if (demo.status === 'not-cs') problems.push(`This demo is for "${i.gameDir}", not Counter-Strike or Condition Zero.`);
    const found = this.d.findGame();
    if (!found.steam) problems.push('Steam wasn\'t found.');
    if (!found.game) problems.push('Counter-Strike 1.6 wasn\'t found (see Settings).');
    else if (i.gameDir.toLowerCase() === 'czero' && !found.game.czeroDir) problems.push('This is a Condition Zero demo, and Condition Zero isn\'t installed (Steam app 80). Install it in Steam to watch it.');
    // 0.8: old map versions found in the map pool are put in place when the demo is fixed; only missing ones need a warning.
    if (demo.map && (demo.map.kind === 'bad' || demo.map.kind === 'warn')) {
      warnings.push(`This demo needs ${demo.map.kind === 'bad' ? `the map ${i.map}, which isn't found` : `an older version of ${i.map}, which isn't found`}. Add a folder with old maps in Settings → Old map versions, or the game may stop when it loads the map.`);
    }
    const needsFix = this.needsFix(key);
    return {
      key,
      name: demo.name,
      mode: i.maps.length > 1 ? 'playdemo' : 'viewdemo',
      maps: i.maps,
      gameName: i.gameDir.toLowerCase() === 'czero' ? 'Condition Zero' : 'CS 1.6',
      needsFix,
      fixedCopy: demo.fixedCopy ?? (needsFix ? fixedOutputPath(this.d.outputFolder(), demo.name, this.d.fixed.ownOutput(key)).path : undefined),
      problems,
      warnings,
    };
  }

  /** True unless the demo plays as it is (a loose protocol-48 file) or has a valid fixed copy. */
  private needsFix(key: string): boolean {
    const row = this.d.library.row(key)!;
    if (row.demo.status === 'fixed') return false;
    return row.demo.status !== 'plays' || !!row.candidate.zipEntry;
  }

  /** F6: adds the CS2 version a demo needs as its own copy (once). Only reads Steam's files. */
  async addCs2Build(key: string): Promise<WatchProgress> {
    const say = (p: Omit<WatchProgress, 'key'>): WatchProgress => { const full = { key, ...p }; this.d.onProgress(full); return full; };
    if (this.busy) return say({ stage: 'error', message: 'SpaceDemo is busy with another demo; wait for it first.' });
    const i = this.d.library.row(key)?.demo.info;
    if (!i?.cs2) return say({ stage: 'error', message: 'This isn\'t a CS2 demo.' });
    const c = this.cs2Info(i.cs2.protocol, i.cs2.gameBuild);
    const setup = c.cs2?.setup;
    if (!setup || !c.build) return say({ stage: 'done', message: c.cs2?.playsIn ? `CS2 ${c.cs2.build} is already here.` : c.problems.join(' ') });
    if (c.install?.kind === 'copy') return say({ stage: 'done', message: `CS2 ${c.build.patch} is already here.` });
    const place = this.cs2Place();
    if (!place.folder) return say({ stage: 'error', message: 'There is no folder for CS2 version copies.' });
    if (!setup.steamIsOnIt && !setup.downloaded) return say({ stage: 'error', message: `Steam's CS2 isn't on ${c.build.patch}, and Steam hasn't downloaded it either. Do one of the two steps first.` });
    if ((this.d.cs2Running ?? isCs2Running)()) return say({ stage: 'error', message: 'Close CS2 first, so its files don\'t change while they are copied.' });
    this.busy = true;
    try {
      const gb = (n: number) => (n / 1e9).toFixed(1);
      const onProgress = (p: { bytes: number; totalBytes: number }) => say({ stage: 'copying', message: `Adding CS2 ${c.build!.patch}: ${gb(p.bytes)} of ${gb(p.totalBytes)} GB copied…` });
      say({ stage: 'copying', message: `Adding CS2 ${c.build.patch} to ${setup.folder}…` });
      const steam = place.installs.find((x) => x.kind === 'steam');
      const r = setup.steamIsOnIt && steam
        ? await copySteamCs2(steam, place.folder, onProgress)
        : await importDownloadedBuild(place.steamDir!, c.build, place.folder, onProgress);
      if (!r.ok) return say({ stage: 'error', message: r.message });
      const back = setup.steamIsOnIt ? ' You can switch Steam\'s CS2 back to "Default Public Version" now.' : '';
      return say({ stage: 'done', message: `${r.message}${back}` });
    } catch (err) {
      return say({ stage: 'error', message: `Adding CS2 ${c.build.patch} stopped: ${(err as Error).message}` });
    } finally {
      this.busy = false;
    }
  }

  private async watchCs2(key: string, options: { keepCopy?: boolean }, say: (p: Omit<WatchProgress, 'key'>) => WatchProgress): Promise<WatchProgress> {
    const row = this.d.library.row(key)!;
    const i = row.demo.info!.cs2!;
    const c = this.cs2Info(i.protocol, i.gameBuild);
    if (!c.install) return say({ stage: 'error', message: c.problems.join(' ') || 'No CS2 for this demo.' });
    const place = this.cs2Place();
    say({ stage: 'starting', message: c.install.kind === 'steam' ? 'Starting CS2 through Steam…' : `Starting CS2 ${c.install.patch} from ${c.install.dir}…` });
    let plan;
    try {
      plan = planCs2Launch(row.candidate.file, c.install, place.steamExe, { name: row.demo.name });
    } catch (err) {
      return say({ stage: 'error', message: (err as Error).message });
    }
    const running = this.d.cs2Running ?? isCs2Running;
    const res = launchCs2(plan, { running, start: this.d.startCs2 });
    if (!res.started) return say({ stage: 'error', message: res.message });
    const playing = say({ stage: 'playing', message: res.message, notes: c.warnings.length ? c.warnings : undefined });
    if (this.d.noWait) return playing;
    void waitForGameClose(running, { sleep: this.d.sleep }).then((how) => {
      const removed = how === 'closed' && !options.keepCopy ? cleanupCopies(plan.install.csgoDir).removed.length : 0;
      say({ stage: 'done', message: how === 'never-started' ? 'CS2 didn\'t start (or closed at once).' : `CS2 closed.${removed ? ' The copy in the game folder was removed.' : ''}` });
    });
    return playing;
  }

  async watch(key: string, options: { speed?: number; keepCopy?: boolean } = {}): Promise<WatchProgress> {
    const say = (p: Omit<WatchProgress, 'key'>): WatchProgress => { const full = { key, ...p }; this.d.onProgress(full); return full; };
    if (this.busy) return say({ stage: 'error', message: 'Another demo is being started; wait for it first.' });
    const info = this.info(key);
    if ('error' in info) return say({ stage: 'error', message: info.error });
    if (info.problems.length) return say({ stage: 'error', message: info.problems.join(' ') });
    if (info.cs2) {
      this.busy = true;
      try { return await this.watchCs2(key, options, say); } finally { this.busy = false; }
    }
    this.busy = true;
    try {
      const row = this.d.library.row(key)!;
      const found = this.d.findGame();
      let source = row.demo.fixedCopy ?? (row.candidate.zipEntry ? undefined : row.candidate.file);
      let done: string[] | undefined;
      let notes: string[] | undefined;

      if (info.needsFix) {
        say({ stage: 'fixing', message: 'Fixing: repairing, converting for today\'s CS 1.6 and putting the original voice back…' });
        const r = await this.d.fixer.fixOne(key, row.candidate, row.demo.name, ({ done, total }) =>
          say({ stage: 'fixing', message: `Fixing: AI voice enhancement — ${Math.round(done)} of ${Math.round(total)} s of voice done…` }));
        if (!r.ok || !r.output) return say({ stage: 'error', message: `Fixing didn't work: ${r.error}` });
        source = r.output;
        done = r.done;
        notes = r.notes;
      }
      if (!source) return say({ stage: 'error', message: 'No playable copy of this demo.' });
      // 0.8: put the old map back if it was removed from cstrike_downloads since the demo was fixed.
      const rec = this.d.fixed.peek(key);
      if (!info.needsFix && rec?.oldMap && found.game && !existsSync(join(found.game.dir, 'cstrike_downloads', 'maps', `${rec.oldMap.installName}.bsp`))) {
        try {
          const source = existsSync(rec.oldMap.source) ? rec.oldMap.source : undefined;
          const p = source ? undefined : planOldMap(row.demo.info!.map, row.demo.info!.mapChecksum, found.game.dir, this.d.mapFolders?.() ?? []);
          const from = source ?? (p?.kind === 'install' ? p.source : undefined);
          if (from) installOldMap(found.game.dir, { kind: 'install', source: from, installName: rec.oldMap.installName, rename: true }, this.d.mapFolders?.() ?? []);
        } catch { /* the game will say what's missing */ }
      }

      say({ stage: 'starting', message: 'Starting Counter-Strike through Steam…', done, notes });
      let plan: LaunchPlan;
      try {
        plan = planLaunch(source, found.steam!, found.game!, { mode: 'auto', speed: options.speed ?? 1 });
      } catch (err) {
        return say({ stage: 'error', message: (err as Error).message, done, notes });
      }
      const running = this.d.gameRunning ?? isGameRunning;
      const res = launch(plan, { gameRunning: running, start: this.d.start, keepCopy: options.keepCopy });
      if (!res.started) return say({ stage: 'error', message: res.message, done, notes });
      const playing = say({ stage: 'playing', message: res.message, done, notes });
      if (this.d.noWait) return playing;

      // When the game closes, remove the copy we put in cdf_test (unless the person asked to keep it).
      void waitForGameClose(running, { sleep: this.d.sleep }).then((how) => {
        const removed = how === 'closed' && !options.keepCopy ? cleanupCopies(plan.modDir).removed.length : 0;
        say({ stage: 'done', message: how === 'never-started' ? 'The game didn\'t start (or closed at once).' : `Counter-Strike closed.${removed ? ' The copy in the game folder was removed.' : ''}`, done, notes });
      });
      return playing;
    } finally {
      this.busy = false;
    }
  }
}
