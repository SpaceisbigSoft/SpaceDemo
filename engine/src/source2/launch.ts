// Start a CS2 demo in the CS2 build it needs (plan F6, option A, owner 2026-12-05): one click.
//
// Steam's normal CS2 starts through Steam (steam.exe -applaunch 730 -insecure +playdemo …), like CS 1.6.
// A build copy (option A) starts its own cs2.exe directly with -insecure (owner's test 2026-12-05: Steam doesn't step in,
// the copy logs on to Steam and plays the demo while the normal CS2 stays on today's build).
// Anti-cheat rule (owner, mandatory): always -insecure (VAC off), offline demo playback only; nothing in CS2 is changed.
// The only file written in a CS2 folder is the demo copy in our own game\csgo\cdf_test\ folder, listed for cleanup
// (engine/src/launch/cleanup.ts) and removed after the game closes. The original demo is never touched.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { writeNewFile } from '../fix/safe-output.js';
import { cleanupCopies, DEMO_FOLDER, recordCopy, sha256 } from '../launch/cleanup.js';
import { safeDemoName } from '../launch/launch.js';
import { CS2_APP_ID, type Cs2Install } from './builds.js';

export interface Cs2LaunchPlan {
  source: string;
  install: Cs2Install;
  /** The copy inside <csgo>\cdf_test. */
  target: string;
  copyNeeded: boolean;
  /** As the console wants it: "cdf_test/<name>". */
  gamePath: string;
  exe: string;
  args: string[];
  cwd?: string;
  problems: string[];
}

/** Arguments; -insecure is always there (anti-cheat rule); -console too (owner, 2026-12-05: always with the console). */
export function cs2Args(install: Cs2Install, gamePath: string): string[] {
  if (!/^[A-Za-z0-9_\-/]+$/.test(gamePath)) throw new Error(`Demo name "${gamePath}" has characters the game console can't take.`);
  const play = ['-insecure', '-console', '-condebug', '+playdemo', gamePath];
  return install.kind === 'steam' ? ['-applaunch', String(CS2_APP_ID), ...play] : play;
}

export function planCs2Launch(demo: string, install: Cs2Install, steamExe: string | undefined, options: { name?: string } = {}): Cs2LaunchPlan {
  const problems: string[] = [];
  const folder = join(install.csgoDir, DEMO_FOLDER);
  const base = safeDemoName(options.name ?? demo);
  const size = statSync(demo).size;
  let target = join(folder, `${base}.dem`);
  let copyNeeded = true;
  let hash: string | undefined;
  for (let n = 2; existsSync(target); n++) {
    if (statSync(target).size === size) {
      hash ??= sha256(new Uint8Array(readFileSync(demo)));
      if (sha256(new Uint8Array(readFileSync(target))) === hash) { copyNeeded = false; break; }
    }
    target = join(folder, `${base}_${n}.dem`);
  }
  const gamePath = `${DEMO_FOLDER}/${target.split(/[\\/]/).pop()!.replace(/\.dem$/i, '')}`;
  let args: string[] = [];
  try { args = cs2Args(install, gamePath); } catch (e) { problems.push((e as Error).message); }
  let exe = install.exe;
  if (install.kind === 'steam') {
    if (!steamExe) problems.push('Steam wasn\'t found, so today\'s CS2 can\'t be started through it.');
    exe = steamExe ?? '';
  }
  return { source: resolve(demo), install, target, copyNeeded, gamePath, exe, args, cwd: install.kind === 'copy' ? join(install.dir, 'game', 'bin', 'win64') : undefined, problems };
}

/** Is any CS2 (cs2.exe) running? A second one would fight the first over Steam. */
export function isCs2Running(): boolean {
  if (process.platform !== 'win32') return false;
  try {
    const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq cs2.exe', '/NH', '/FO', 'CSV'], { encoding: 'utf8', windowsHide: true });
    return /"cs2\.exe"/i.test(out);
  } catch {
    return false;
  }
}

export interface Cs2LaunchResult { started: boolean; message: string }

export function launchCs2(plan: Cs2LaunchPlan, deps: { running?: () => boolean; start?: (exe: string, args: string[], cwd?: string) => void } = {}): Cs2LaunchResult {
  if (plan.problems.length) return { started: false, message: plan.problems.join(' ') };
  if ((deps.running ?? isCs2Running)()) return { started: false, message: 'CS2 is already open. Close it first, then press Watch again.' };
  cleanupCopies(plan.install.csgoDir, { keep: [plan.target] });
  if (plan.copyNeeded) {
    mkdirSync(join(plan.install.csgoDir, DEMO_FOLDER), { recursive: true });
    const bytes = new Uint8Array(readFileSync(plan.source));
    writeNewFile([plan.source], plan.target, bytes);
    recordCopy(plan.install.csgoDir, plan.target, bytes, plan.source);
  }
  const start = deps.start ?? ((exe, args, cwd) => { spawn(exe, args, { cwd, detached: true, stdio: 'ignore' }).unref(); });
  start(plan.exe, plan.args, plan.cwd);
  const which = plan.install.kind === 'steam' ? 'today\'s CS2' : `CS2 ${plan.install.patch} (your copy in ${plan.install.dir})`;
  return { started: true, message: `Starting ${which} with ${plan.gamePath}. Press Shift+F2 in the game for the demo controls.` };
}
