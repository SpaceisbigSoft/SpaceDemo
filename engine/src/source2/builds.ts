// Which CS2 build plays an old CS2 demo, and where that build is on this PC (plan F6, option A, owner 2026-12-05).
//
// Facts (owner's tests 2026-12-04/05, Reference → "Option A side-by-side test"):
// - A CS2 demo only plays fully on the CS2 build it was recorded on. Today's build refuses older demos ("Network version
//   N is incompatible"); forcing the number lets them load, but guns, arms and players are missing (models and the
//   animation system changed), so the file can't be repaired for today's game.
// - Steam offers numbered older builds (Properties → Game Versions & Betas): 1.40.8.8 … 1.42.0.1.
// - A demo's header holds the network protocol (field 2) and the game build (field 13). The protocol is the build's patch
//   version with the dots removed: 1.40.8.8 = 14088, 1.41.4.1 = 14141, 1.42.0.1 = 14201. Game builds seen: 10477 =
//   1.40.8.8, 10603 = 1.41.2.9, 10955 = 1.42.0.1.
// - Option A (owner's choice): each old build is kept as its own copy beside the normal CS2 (e.g.
//   D:\SpaceDemo CS2 builds\1.40.8.8\game\bin\win64\cs2.exe). A copy started directly with -insecure plays the demo while
//   the normal CS2 stays on today's build; Steam doesn't know the copy, so it never updates it.
// Anti-cheat rule: nothing in any CS2 folder is changed; copies are Valve's own unmodified files; always -insecure, offline.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { FileFrames, DemCmd, payloadOf, parseFileHeader, parseFileInfo } from './demo.js';
import { parseVdf, vdfObject, vdfString } from '../launch/vdf.js';

export const CS2_APP_ID = 730;

export interface Cs2Depot {
  depot: number;
  manifest: string;
}

export interface Cs2SteamBuild {
  /** Steam's name for the build (Game Versions & Betas), also steam.inf PatchVersion. */
  patch: string;
  protocol: number;
  /** Game build number ("Build: N" in the console; demo header field 13), when known. */
  gameBuild?: number;
  /** Date Steam shows for the build, when known (YYYY-MM-DD). */
  date?: string;
  /** Depots and manifests for Steam's download_depot command, when known. */
  depots?: Cs2Depot[];
}

/** The numbered builds Steam offers for CS2 (owner's Steam, 2026-12-04), oldest first. */
export const CS2_STEAM_BUILDS: Cs2SteamBuild[] = [
  {
    patch: '1.40.8.8', protocol: 14088, gameBuild: 10477, date: '2025-07-16',
    // From the owner's appmanifest_730.acf while CS2 was on 1.40.8.8 (buildid 19251152), 2026-12-05.
    depots: [
      { depot: 2347770, manifest: '5023020258185551340' },
      { depot: 2347771, manifest: '366892905078765270' },
      { depot: 2347774, manifest: '2710000399235967142' },
    ],
  },
  { patch: '1.41.2.9', protocol: 14129, gameBuild: 10603, date: '2026-01-19' },
  { patch: '1.41.4.1', protocol: 14141, date: '2026-04-19' },
  { patch: '1.41.6.7', protocol: 14167, date: '2026-07-06' },
  { patch: '1.41.8.1', protocol: 14181, date: '2026-09-21' },
  { patch: '1.42.0.0', protocol: 14200 },
  { patch: '1.42.0.1', protocol: 14201, gameBuild: 10955 },
];

/** "1.40.8.8" → 14088 (the patch version without dots); undefined for anything else. */
export function protocolOfPatch(patch: string | undefined): number | undefined {
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec((patch ?? '').trim());
  return m ? Number(m.slice(1).join('')) : undefined;
}

/** What SpaceDemo needs to know about a CS2 demo to play it. Reads only the first frame and the file-info frame. */
export interface Cs2DemoInfo {
  protocol?: number;
  gameBuild?: number;
  map?: string;
  serverName?: string;
  clientName?: string;
  /** Length in seconds (from the file-info frame; missing when the recording was cut off). */
  seconds?: number;
  rounds?: number;
}

export function readCs2DemoInfo(path: string): Cs2DemoInfo {
  const ff = new FileFrames(path);
  try {
    const first = ff.frameAt(16);
    if (!first || first.cmd !== DemCmd.FileHeader) return {};
    const h = parseFileHeader(payloadOf(first));
    const info: Cs2DemoInfo = { protocol: h.patchVersion, gameBuild: h.buildNum, map: h.mapName, serverName: h.serverName, clientName: h.clientName };
    if (ff.fileInfoOffset > 16 && ff.fileInfoOffset < ff.size) {
      const fi = ff.frameAt(ff.fileInfoOffset);
      if (fi && fi.cmd === DemCmd.FileInfo) {
        const f = parseFileInfo(payloadOf(fi));
        if (f.playbackTime !== undefined) info.seconds = f.playbackTime;
        if (f.roundStartTicks.length) info.rounds = f.roundStartTicks.length;
      }
    }
    return info;
  } finally {
    ff.close();
  }
}

/** A CS2 folder on this PC that can play demos. */
export interface Cs2Install {
  /** The folder that holds game\ (Steam's "Counter-Strike Global Offensive", or a copy's folder). */
  dir: string;
  /** 'steam' = Steam's normal CS2; 'copy' = a build kept beside it (option A). */
  kind: 'steam' | 'copy';
  /** steam.inf PatchVersion, e.g. "1.40.8.8". */
  patch?: string;
  protocol?: number;
  csgoDir: string;
  exe: string;
  /** Steam's normal CS2 only: the build chosen in Steam (UserConfig BetaKey), and whether an update is waiting. */
  betaKey?: string;
  updatePending?: boolean;
}

function isFile(p: string): boolean {
  try { return statSync(p).isFile(); } catch { return false; }
}

/** steam.inf PatchVersion of a CS2 folder (the files on disk, not what Steam plans to download). */
export function readCs2Patch(dir: string): string | undefined {
  try {
    const m = /^PatchVersion=(.*)$/m.exec(readFileSync(join(dir, 'game', 'csgo', 'steam.inf'), 'utf8'));
    return m ? m[1].trim() : undefined;
  } catch {
    return undefined;
  }
}

/** A CS2 folder (holding game\bin\win64\cs2.exe and game\csgo\steam.inf), or undefined when it isn't one. */
export function readCs2Install(dir: string, kind: Cs2Install['kind']): Cs2Install | undefined {
  const exe = join(dir, 'game', 'bin', 'win64', 'cs2.exe');
  const csgoDir = join(dir, 'game', 'csgo');
  if (!isFile(exe) || !isFile(join(csgoDir, 'steam.inf'))) return undefined;
  const patch = readCs2Patch(dir);
  return { dir, kind, patch, protocol: protocolOfPatch(patch), csgoDir, exe };
}

/** Steam's normal CS2: the first library with appmanifest_730.acf whose folder is a CS2 folder. */
export function findSteamCs2(libraries: string[]): Cs2Install | undefined {
  for (const lib of libraries) {
    const mf = join(lib, 'steamapps', `appmanifest_${CS2_APP_ID}.acf`);
    if (!isFile(mf)) continue;
    let installdir = 'Counter-Strike Global Offensive', betaKey: string | undefined, flags: number | undefined;
    try {
      const app = vdfObject(parseVdf(readFileSync(mf, 'utf8')), 'AppState');
      installdir = vdfString(app, 'installdir') || installdir;
      betaKey = vdfString(vdfObject(app, 'UserConfig'), 'BetaKey');
      const f = vdfString(app, 'StateFlags');
      if (f && /^\d+$/.test(f)) flags = Number(f);
    } catch { /* use the default folder name */ }
    const inst = readCs2Install(join(lib, 'steamapps', 'common', installdir), 'steam');
    if (!inst) continue;
    inst.betaKey = betaKey || 'public';
    inst.updatePending = flags !== undefined && flags !== 4; // 4 = fully installed, nothing waiting
    return inst;
  }
  return undefined;
}

/** Copies kept in the builds folder: every sub-folder that is a CS2 folder. */
export function findCs2Copies(buildsFolder: string | undefined): Cs2Install[] {
  if (!buildsFolder || !existsSync(buildsFolder)) return [];
  const out: Cs2Install[] = [];
  let names: string[] = [];
  try { names = readdirSync(buildsFolder); } catch { return []; }
  for (const n of names.sort()) {
    const inst = readCs2Install(join(buildsFolder, n), 'copy');
    if (inst) out.push(inst);
  }
  return out;
}

export function findCs2Installs(libraries: string[], buildsFolder: string | undefined): Cs2Install[] {
  const steam = findSteamCs2(libraries);
  return [...(steam ? [steam] : []), ...findCs2Copies(buildsFolder)];
}

export type Cs2Choice =
  /** Play it in this install. `exact` = recorded on this very build. */
  | { kind: 'play'; install: Cs2Install; exact: boolean; build?: Cs2SteamBuild; note?: string }
  /** The build it needs isn't on this PC yet. */
  | { kind: 'missing'; build: Cs2SteamBuild; note?: string }
  /** Newer than every CS2 here: update CS2 in Steam. */
  | { kind: 'too-new'; protocol: number }
  | { kind: 'unknown'; reason: string };

/**
 * The build for a demo: the Steam build with the demo's protocol, else the nearest newer one Steam offers (a demo
 * recorded on a build in between). Steam's normal CS2 counts when it is on that build; when the demo is newer than every
 * numbered build, Steam's normal CS2 plays it if it is new enough.
 */
export function chooseCs2Build(demo: Cs2DemoInfo, installs: Cs2Install[], builds: Cs2SteamBuild[] = CS2_STEAM_BUILDS): Cs2Choice {
  const p = demo.protocol;
  if (!p) return { kind: 'unknown', reason: 'The demo doesn\'t say which CS2 version recorded it.' };
  const sorted = [...builds].sort((a, b) => a.protocol - b.protocol);
  const target = sorted.find((b) => b.protocol >= p);
  const exactTarget = target?.protocol === p || (target?.gameBuild !== undefined && target.gameBuild === demo.gameBuild);
  const steam = installs.find((i) => i.kind === 'steam');
  const pick = (patch: string) => installs.find((i) => i.kind === 'copy' && i.patch === patch) ?? (steam?.patch === patch ? steam : undefined);

  if (target) {
    const note = exactTarget ? undefined
      : sorted[0] === target && p < target.protocol
        ? `This demo is older than every CS2 version Steam offers; ${target.patch} is the closest and may not show everything.`
        : `Recorded on CS2 ${patchFromProtocol(p) ?? p}, which Steam doesn't offer; ${target.patch} is the closest.`;
    const inst = pick(target.patch);
    if (inst) return { kind: 'play', install: inst, exact: exactTarget, build: target, note };
    // Today's CS2 may be newer than the list and the demo newer than every listed build (handled below).
    return { kind: 'missing', build: target, note };
  }
  if (steam?.protocol !== undefined && steam.protocol >= p) {
    return { kind: 'play', install: steam, exact: steam.protocol === p, note: steam.protocol === p ? undefined : 'Newer than the CS2 versions SpaceDemo knows; trying today\'s CS2.' };
  }
  const copy = installs.find((i) => i.kind === 'copy' && i.protocol === p);
  if (copy) return { kind: 'play', install: copy, exact: true };
  return { kind: 'too-new', protocol: p };
}

/** 14088 → "1.40.8.8" (best guess: 1.<two digits>.<digit>.<digit>). */
export function patchFromProtocol(protocol: number): string | undefined {
  const s = String(protocol);
  return /^1\d{4}$/.test(s) ? `1.${s.slice(1, 3)}.${s[3]}.${s[4]}` : undefined;
}

/** The lines to paste into Steam's console (steam://open/console) to download a build, when its manifests are known. */
export function downloadCommands(build: Cs2SteamBuild): string[] {
  return (build.depots ?? []).map((d) => `download_depot ${CS2_APP_ID} ${d.depot} ${d.manifest}`);
}
