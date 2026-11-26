// Which Steam game plays a GoldSrc Counter-Strike demo (plan F5, 2026-11-26).
// A demo's header names its game folder: "cstrike" = Counter-Strike 1.6 (Steam app 10), "czero" = Counter-Strike:
// Condition Zero (Steam app 80). Both live in the same Half-Life folder (…\steamapps\common\Half-Life\cstrike and \czero),
// use the same network protocol (48 today) and the same game code, so the reader, the fixer and the Details tabs treat
// them alike; only the game that plays the demo, its folder and its Steam app id differ.
// Anti-cheat rule (owner): both start through Steam with -insecure (VAC off), offline; nothing in the game is changed.

export type GameKind = 'cstrike' | 'czero';

export interface GoldSrcGame {
  kind: GameKind;
  /** Steam app id passed to -applaunch. */
  appId: number;
  /** Plain name for messages. */
  name: string;
  /** The game's folder inside the Half-Life folder (also the demo header's game folder). */
  folder: string;
}

export const GAMES: Record<GameKind, GoldSrcGame> = {
  cstrike: { kind: 'cstrike', appId: 10, name: 'Counter-Strike 1.6', folder: 'cstrike' },
  czero: { kind: 'czero', appId: 80, name: 'Condition Zero', folder: 'czero' },
};

/** The game a demo's game folder belongs to, or undefined for other GoldSrc games (Half-Life, TFC, DoD...). */
export function gameOf(gameDir: string | undefined): GoldSrcGame | undefined {
  const k = (gameDir ?? '').toLowerCase();
  return k === 'cstrike' || k === 'czero' ? GAMES[k] : undefined;
}

/** True for the Counter-Strike games SpaceDemo opens, fixes and plays. */
export function isCounterStrikeGame(gameDir: string | undefined): boolean {
  return gameOf(gameDir) !== undefined;
}
