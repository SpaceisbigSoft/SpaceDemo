// Making a CS2 build copy for option A (plan F6, owner 2026-12-05): once per build, never again.
// Two ways, both only READ Steam's files:
//   1. copySteamCs2: Steam's normal CS2 is on the wanted build right now (the person switched it once in Steam):
//      copy it to <builds folder>\<patch>, then the person switches Steam back. (The owner's test: 56.6 GB, 58 s.)
//   2. importDownloadedBuild: the person pasted the download_depot lines into Steam's console; Steam put each depot in
//      <Steam>\steamapps\content\app_730\depot_<id>\: those folders are merged into <builds folder>\<patch>.
// The copy is made under "<patch>.partial" and renamed when complete, so a half-made copy never counts as a build.
// Existing files are never replaced. Crash dumps, console logs and demo folders aren't copied.
import { constants, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { copyFile, readdir, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { readCs2Install, readCs2Patch, type Cs2Install, type Cs2SteamBuild, CS2_APP_ID } from './builds.js';

export interface CopyProgress {
  files: number;
  bytes: number;
  totalFiles: number;
  totalBytes: number;
}

export interface CopyResult {
  ok: boolean;
  message: string;
  install?: Cs2Install;
  files?: number;
  bytes?: number;
}

/** Paths (relative, forward slashes, lower case) a copy leaves out. */
export function skipInCopy(rel: string): boolean {
  const r = rel.replace(/\\/g, '/').toLowerCase();
  return /\.mdmp$/.test(r) || r === 'game/csgo/console.log' || /^game\/csgo\/(cdf_test|spacedemo_test)(\/|$)/.test(r);
}

interface Entry { from: string; rel: string; size: number }

async function listTree(root: string, skip: (rel: string) => boolean): Promise<Entry[]> {
  const out: Entry[] = [];
  async function walk(dir: string): Promise<void> {
    for (const d of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, d.name);
      const rel = relative(root, full).replace(/\\/g, '/');
      if (skip(rel)) continue;
      if (d.isDirectory()) await walk(full);
      else if (d.isFile()) out.push({ from: full, rel, size: (await stat(full)).size });
    }
  }
  await walk(root);
  return out;
}

async function copyTrees(sources: string[], target: string, skip: (rel: string) => boolean, onProgress?: (p: CopyProgress) => void): Promise<{ files: number; bytes: number }> {
  const lists = await Promise.all(sources.map((s) => listTree(s, skip)));
  const all = lists.flat();
  const total: CopyProgress = { files: 0, bytes: 0, totalFiles: all.length, totalBytes: all.reduce((s, e) => s + e.size, 0) };
  let last = 0;
  for (const e of all) {
    const to = join(target, e.rel);
    mkdirSync(join(to, '..'), { recursive: true });
    // COPYFILE_EXCL: never replace a file (two depots never hold the same file; a repeat would be a mistake).
    await copyFile(e.from, to, constants.COPYFILE_EXCL);
    total.files++;
    total.bytes += e.size;
    const now = Date.now();
    if (onProgress && (now - last > 500 || total.files === total.totalFiles)) { last = now; onProgress({ ...total }); }
  }
  return { files: total.files, bytes: total.bytes };
}

function startTarget(buildsFolder: string, patch: string): { target: string; partial: string } | { error: string } {
  if (!/^\d+(\.\d+){3}$/.test(patch)) return { error: `"${patch}" isn't a CS2 version number.` };
  const target = join(buildsFolder, patch);
  const partial = `${target}.partial`;
  if (existsSync(target)) return { error: `${target} already exists. SpaceDemo doesn't replace a build copy; delete that folder first if it is broken.` };
  if (existsSync(partial)) return { error: `${partial} is left from a copy that didn't finish. Delete that folder, then try again.` };
  mkdirSync(partial, { recursive: true });
  return { target, partial };
}

/** Copies Steam's normal CS2 (on the build it has right now) into <buildsFolder>\<patch>. */
export async function copySteamCs2(steam: Cs2Install, buildsFolder: string, onProgress?: (p: CopyProgress) => void): Promise<CopyResult> {
  const patch = readCs2Patch(steam.dir);
  if (!patch) return { ok: false, message: `Couldn't read CS2's version in ${steam.dir}.` };
  if (steam.updatePending) return { ok: false, message: 'Steam is still downloading or waiting to update CS2. Let it finish (or switch it to the version you want and let that finish), then try again.' };
  const t = startTarget(buildsFolder, patch);
  if ('error' in t) return { ok: false, message: t.error };
  const r = await copyTrees([steam.dir], t.partial, skipInCopy, onProgress);
  if (readCs2Patch(steam.dir) !== patch) return { ok: false, message: `CS2 changed version while it was being copied. The unfinished copy is in ${t.partial}; delete it and try again.` };
  renameSync(t.partial, t.target);
  return { ok: true, message: `CS2 ${patch} copied to ${t.target}.`, install: readCs2Install(t.target, 'copy'), ...r };
}

/** Where Steam's download_depot puts a depot. */
export function depotFolder(steamDir: string, depot: number): string {
  return join(steamDir, 'steamapps', 'content', `app_${CS2_APP_ID}`, `depot_${depot}`);
}

/** Merges the depots that download_depot fetched into <buildsFolder>\<patch>. Steam's download folders are left as they are. */
export async function importDownloadedBuild(steamDir: string, build: Cs2SteamBuild, buildsFolder: string, onProgress?: (p: CopyProgress) => void): Promise<CopyResult> {
  const depots = build.depots ?? [];
  if (!depots.length) return { ok: false, message: `SpaceDemo doesn't know the download numbers for CS2 ${build.patch}.` };
  const missing = depots.map((d) => depotFolder(steamDir, d.depot)).filter((f) => !existsSync(f) || !statSync(f).isDirectory());
  if (missing.length) return { ok: false, message: `Steam hasn't finished these downloads yet: ${missing.join(', ')}. Wait until Steam's console says each download is complete.` };
  const t = startTarget(buildsFolder, build.patch);
  if ('error' in t) return { ok: false, message: t.error };
  const r = await copyTrees(depots.map((d) => depotFolder(steamDir, d.depot)), t.partial, skipInCopy, onProgress);
  const got = readCs2Patch(t.partial);
  if (got !== build.patch) return { ok: false, message: `The downloaded files are CS2 ${got ?? '(unknown)'}, not ${build.patch}. The copy is in ${t.partial}; delete it.` };
  if (!readCs2Install(t.partial, 'copy')) return { ok: false, message: `The downloaded files don't hold cs2.exe. The copy is in ${t.partial}; delete it.` };
  renameSync(t.partial, t.target);
  return { ok: true, message: `CS2 ${build.patch} added to ${t.target}. Steam's download folders can be deleted now: ${depots.map((d) => depotFolder(steamDir, d.depot)).join(', ')}.`, install: readCs2Install(t.target, 'copy'), ...r };
}
