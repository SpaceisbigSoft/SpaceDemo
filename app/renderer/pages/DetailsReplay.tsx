// Phase 5 tab of the details page: 2D radar replay (5.j), step 1 — every player the demo knows about moving on the map
// as a round plays, with play/pause, speed, a timeline with kills and the bomb, and a round-events list to jump around.
// Known positions only, each source drawn differently (owner's rule: confirmed and uncertain must never look the same):
//   seen = solid dot with view direction · radar (teammate, POV) = smaller solid dot · heard = dot with a ring ·
//   last seen = hollow dashed dot that fades out over 15 s. Estimated positions (2.16) come in the next step.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DemoDetails, HeatKill, ReplayData, ReplayPlayer, CombinedData } from '../../shared/api.js';
import { CombineSwitch } from './DetailsCombined.js';
import { formatLength } from '../format.js';

const SPEEDS = [0.5, 1, 2, 4];
const LAST_SEEN_FOR = 15;
const sideClass = (t?: 'T' | 'CT') => (t === 'T' ? 't' : t === 'CT' ? 'ct' : '');

type Source = 'seen' | 'radar' | 'heard' | 'estimated' | 'last' | 'dead' | 'unknown';
interface PlayerNow {
  p: ReplayPlayer; source: Source; x?: number; y?: number; dir?: number; age?: number; weapon?: string; kill?: HeatKill;
  /** Estimated (2.16): uncertainty radius (pixels), confidence %, after his last known position, couldn't be walked. */
  radius?: number; confidence?: number; held?: boolean; impossible?: boolean;
  /** Estimated: the route of this stretch (pixels), drawn dashed. */
  route?: [number, number][];
}
const EST = 7;

/** Index of the last entry (stride `w`) whose time is ≤ t, or -1. */
function lastAt(flat: number[], w: number, t: number): number {
  let lo = 0, hi = flat.length / w - 1, best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (flat[mid * w] <= t) { best = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return best;
}

export function playerAt(p: ReplayPlayer, t: number, kills: HeatKill[], estimates = false): PlayerNow {
  const weapon = [...p.weapons].reverse().find(([wt]) => wt <= t)?.[1];
  const kill = kills.find((k) => k.victim === p.name && k.time <= t);
  if (kill) return { p, source: 'dead', x: kill.vx, y: kill.vy, kill, weapon };
  const i = lastAt(p.seen, 5, t);
  if (i >= 0 && p.seen[i * 5 + 4] === 1 && t - p.seen[i * 5] <= 0.35) {
    let x = p.seen[i * 5 + 1], y = p.seen[i * 5 + 2];
    const dir = p.seen[i * 5 + 3];
    const j = i + 1;
    // Smooth movement between two close sightings.
    if (j * 5 < p.seen.length && p.seen[j * 5 + 4] === 1 && p.seen[j * 5] - p.seen[i * 5] <= 1) {
      const f = (t - p.seen[i * 5]) / (p.seen[j * 5] - p.seen[i * 5]);
      x += (p.seen[j * 5 + 1] - x) * f;
      y += (p.seen[j * 5 + 2] - y) * f;
    }
    return { p, source: 'seen', x, y, dir: dir >= 0 ? dir : undefined, weapon };
  }
  const r = lastAt(p.radar, 3, t);
  if (r >= 0 && t - p.radar[r * 3] <= 1.2) return { p, source: 'radar', x: p.radar[r * 3 + 1], y: p.radar[r * 3 + 2], weapon };
  const h = lastAt(p.heard, 3, t);
  if (h >= 0 && t - p.heard[h * 3] <= 0.6) return { p, source: 'heard', x: p.heard[h * 3 + 1], y: p.heard[h * 3 + 2], weapon };
  // Estimated position (2.16): between known positions, or held after the last one.
  if (estimates && p.est) {
    const e = p.est;
    const k = lastAt(e, EST, t + 0.13);
    if (k >= 0 && Math.abs(e[k * EST] - t) <= 0.26) {
      let x = e[k * EST + 1], y = e[k * EST + 2];
      const n = k + 1;
      if (n * EST < e.length && e[n * EST] - e[k * EST] <= 0.3 && t > e[k * EST]) {
        const f = (t - e[k * EST]) / (e[n * EST] - e[k * EST]);
        x += (e[n * EST + 1] - x) * f;
        y += (e[n * EST + 2] - y) * f;
      }
      // The stretch this point belongs to: consecutive points 0.25 s apart.
      let a = k, b = k;
      while (a > 0 && e[a * EST] - e[(a - 1) * EST] <= 0.3) a--;
      while ((b + 1) * EST < e.length && e[(b + 1) * EST] - e[b * EST] <= 0.3) b++;
      const route: [number, number][] = [];
      for (let i = a; i <= b; i += 2) route.push([e[i * EST + 1], e[i * EST + 2]]);
      return { p, source: 'estimated', x, y, weapon, radius: e[k * EST + 3], confidence: e[k * EST + 4], held: e[k * EST + 5] === 1, impossible: e[k * EST + 6] === 1, route };
    }
  }
  // Last known position from any source, fading.
  const cands: [number, number, number][] = [];
  if (i >= 0 && p.seen[i * 5 + 4] === 1) cands.push([p.seen[i * 5], p.seen[i * 5 + 1], p.seen[i * 5 + 2]]);
  if (r >= 0) cands.push([p.radar[r * 3], p.radar[r * 3 + 1], p.radar[r * 3 + 2]]);
  if (h >= 0) cands.push([p.heard[h * 3], p.heard[h * 3 + 1], p.heard[h * 3 + 2]]);
  const last = cands.sort((a, b) => b[0] - a[0])[0];
  if (last && t - last[0] <= LAST_SEEN_FOR) return { p, source: 'last', x: last[1], y: last[2], age: t - last[0], weapon };
  return { p, source: 'unknown', weapon };
}

const STATUS: Record<Source, string> = { seen: 'seen', radar: 'on the radar', heard: 'heard', estimated: 'estimated', last: 'last seen', dead: 'dead', unknown: 'not known' };

export function ReplayTab({ d, tagT, tagCT, start, combined, useCombined = true, onUseCombined }: {
  d: DemoDetails; tagT: string; tagCT: string; start?: { round: number; time: number };
  combined?: CombinedData | { error: string }; useCombined?: boolean; onUseCombined?: (on: boolean) => void;
}) {
  // 5.r: ask for the combined positions once the other recordings of the same rounds are known.
  const canCombine = !!combined && !('error' in combined) && combined.recordings.some((r) => r.relation === 'same-half' && !r.error);
  const wantCombined = canCombine && useCombined;
  const rounds = d.roundDetails.map((r) => r.number);
  const [round, setRound] = useState(start?.round ?? rounds[0] ?? 1);
  // Where to start once the round has loaded (a highlight), then from the round's start as usual.
  const startAt = useRef(start?.time);
  const [data, setData] = useState<ReplayData | { error: string } | undefined>();
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [names, setNames] = useState(true);
  const [showEst, setShowEst] = useState(true);
  const prevCombined = useRef(wantCombined);
  const h = d.heatmap;

  useEffect(() => {
    let live = true;
    setData(undefined);
    setPlaying(false);
    // Only switching between this recording and the combined one keeps the moment.
    const keep = prevCombined.current !== wantCombined;
    prevCombined.current = wantCombined;
    void window.spacedemo.getReplay(d.key, round, wantCombined).then((x) => {
      if (!live) return;
      setData(x);
      // Switching recordings keeps the moment; a new round starts at its start (or at a highlight).
      if (!('error' in x)) {
        const at = startAt.current;
        startAt.current = undefined;
        setT((old) => (at !== undefined ? Math.max(x.start, Math.min(x.end, at)) : keep && old >= x.start && old <= x.end ? old : x.start));
      }
    });
    return () => { live = false; };
  }, [d.key, round, wantCombined]);


  const r = data && !('error' in data) ? data : undefined;
  // Playback: move the clock with the screen's frames.
  const last = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!playing || !r) return;
    let frame = 0;
    const step = (now: number) => {
      const dt = last.current === undefined ? 0 : (now - last.current) / 1000;
      last.current = now;
      setT((x) => {
        const next = Math.min(r.end, x + dt * speed);
        if (next >= r.end) setPlaying(false);
        return next;
      });
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(frame); last.current = undefined; };
  }, [playing, speed, r]);

  const jump = useCallback((to: number) => { if (r) setT(Math.max(r.start, Math.min(r.end, to))); }, [r]);
  const onKey = (e: React.KeyboardEvent) => {
    if (!r || (e.target as HTMLElement).tagName === 'SELECT') return;
    if (e.key === ' ' && (e.target as HTMLElement).tagName !== 'BUTTON') { e.preventDefault(); setPlaying((p) => !p); }
    if (e.key === 'ArrowLeft' && (e.target as HTMLElement).tagName !== 'INPUT') { e.preventDefault(); jump(t - 5); }
    if (e.key === 'ArrowRight' && (e.target as HTMLElement).tagName !== 'INPUT') { e.preventDefault(); jump(t + 5); }
  };

  const now = useMemo(() => (r ? r.players.map((p) => playerAt(p, t, r.kills, showEst && r.estimates)) : []), [r, t, showEst]);
  // Grenades at this moment: in flight (with its trail), going off (HE, flash: a short burst), or smoking.
  const grenNow = useMemo(() => {
    if (!r) return [];
    const out: { kind: 'he' | 'flash' | 'smoke'; x: number; y: number; trail: string; state: 'flying' | 'burst' | 'smoke'; burst: number; title: string; team?: 'T' | 'CT' }[] = [];
    for (const g of r.grenades) {
      const p = g.points, n = p.length / 3;
      const t0 = p[0], t1 = p[(n - 1) * 3];
      const name = g.kind === 'he' ? 'HE grenade' : g.kind === 'flash' ? 'Flashbang' : 'Smoke grenade';
      const title = `${name}${g.thrower ? ` thrown by ${g.thrower}` : ''}`;
      if (t < t0 || t > t1 + (g.kind === 'smoke' ? 0 : 0.6)) continue;
      // Where it stopped moving (a smoke grenade lies still while smoking).
      let land = n - 1;
      while (land > 0 && Math.hypot(p[land * 3 + 1] - p[(land - 1) * 3 + 1], p[land * 3 + 2] - p[(land - 1) * 3 + 2]) < 1.5) land--;
      const k = Math.max(0, lastAt(p, 3, t));
      const pts: string[] = [];
      for (let i = 0; i <= k; i++) pts.push(`${p[i * 3 + 1]},${p[i * 3 + 2]}`);
      const trail = pts.join(' ');
      if (t > t1) out.push({ kind: g.kind, x: p[(n - 1) * 3 + 1], y: p[(n - 1) * 3 + 2], trail: '', state: 'burst', burst: (t - t1) / 0.6, title, team: g.team });
      else if (g.kind === 'smoke' && t >= p[land * 3]) out.push({ kind: 'smoke', x: p[land * 3 + 1], y: p[land * 3 + 2], trail: '', state: 'smoke', burst: 0, title, team: g.team });
      else out.push({ kind: g.kind, x: p[k * 3 + 1], y: p[k * 3 + 2], trail, state: 'flying', burst: 0, title, team: g.team });
    }
    return out;
  }, [r, t]);
  const carrierNow = r?.carrier.find(([a, b]) => t >= a && t <= b)?.[2];
  const bomb = useMemo(() => {
    if (!r) return undefined;
    const ev = r.bomb.filter((b) => b.time <= t);
    const lastEv = ev.at(-1);
    if (!lastEv || lastEv.kind === 'picked up') return undefined;
    const withPos = [...ev].reverse().find((b) => b.x !== undefined);
    return withPos ? { ...lastEv, x: withPos.x!, y: withPos.y! } : undefined;
  }, [r, t]);
  const clock = (x: number) => {
    if (!r) return '';
    if (r.freezeEnd !== undefined && x < r.freezeEnd) return `freeze time ${formatLength(r.freezeEnd - x)}`;
    return formatLength(x - (r.freezeEnd ?? r.start));
  };
  const pct = (x: number) => (r ? `${((x - r.start) / Math.max(1, r.end - r.start)) * 100}%` : '0%');
  const feed = r ? r.kills.filter((k) => k.time <= t && t - k.time < 6) : [];
  const events = r ? [
    ...r.kills.map((k) => ({ time: k.time, text: `${k.killer} → ${k.victim}`, sub: `${k.weapon || 'weapon not recorded'}${k.headshot ? ' · headshot' : ''}`, team: k.killerTeam })),
    ...r.bomb.filter((b) => b.kind === 'planted' || b.kind === 'defused' || b.kind === 'exploded').map((b) => ({ time: b.time, text: `Bomb ${b.kind}`, sub: '', team: undefined as 'T' | 'CT' | undefined })),
  ].sort((a, b) => a.time - b.time) : [];
  const roundIdx = rounds.indexOf(round);
  const unitPx = r?.unitPx ?? 1;

  return (
    <div className="heat-layout" onKeyDown={onKey}>
      <section className="card" aria-labelledby="replay-h" data-testid="details-replay">
        <h2 id="replay-h">Radar replay</h2>
        <div className="log-tools">
          <button type="button" className="btn" disabled={roundIdx <= 0} onClick={() => setRound(rounds[roundIdx - 1])} aria-label="Previous round">‹</button>
          <select className="select" aria-label="Round" value={round} onChange={(e) => setRound(Number(e.target.value))}>
            {d.roundDetails.map((x) => <option key={x.number} value={x.number}>Round {x.number}{x.winner ? ` · ${x.winner === 'T' ? tagT : x.winner === 'CT' ? tagCT : 'draw'} won` : ''}</option>)}
          </select>
          <button type="button" className="btn" disabled={roundIdx < 0 || roundIdx >= rounds.length - 1} onClick={() => setRound(rounds[roundIdx + 1])} aria-label="Next round">›</button>
          <button type="button" className="btn primary" onClick={() => { if (r && t >= r.end) setT(r.start); setPlaying(!playing); }} disabled={!r} data-testid="replay-play" aria-label={playing ? 'Pause' : 'Play'}>
            {playing ? 'Pause' : 'Play'}
          </button>
          <div className="chips" role="group" aria-label="Speed">
            {SPEEDS.map((s) => <button key={s} type="button" className="filter-chip" aria-pressed={speed === s} onClick={() => setSpeed(s)}>{s}×</button>)}
          </div>
          <button type="button" className="filter-chip" aria-pressed={names} onClick={() => setNames(!names)}>Names</button>
          <button type="button" className="filter-chip" aria-pressed={showEst} onClick={() => setShowEst(!showEst)} disabled={!!r && !r.estimates} data-testid="replay-est"
            title="Where a player the demo can't see probably is, worked out from where he was seen before and after">Estimated positions</button>
          <CombineSwitch c={combined} on={useCombined} onChange={(on) => onUseCombined?.(on)} />
        </div>
        {!data && <p className="note" role="status">Loading round {round}…</p>}
        {data && 'error' in data && <p className="problem" role="alert">{data.error}</p>}
        {r && (
          <>
            <div className="heat-map replay-map">
              <svg viewBox={`0 0 ${h.width} ${h.height}`} role="img" aria-label={`Radar at ${clock(t)}: ${now.map((n) => `${n.p.name} ${STATUS[n.source]}`).join(', ')}`} data-testid="replay-svg">
                {h.useMapPicture && d.map.image ? <image href={d.map.image} x={0} y={0} width={h.width} height={h.height} />
                  : <rect x={0} y={0} width={h.width} height={h.height} className="heat-bg" />}
                {!h.useMapPicture && h.floorPath && <path d={h.floorPath} className="heat-floor" />}
                {h.sites.map((s) => (
                  <g key={s.letter + s.x} className="heat-site"><circle cx={s.x} cy={s.y} r={30} /><text x={s.x} y={s.y + 12} textAnchor="middle">{s.letter}</text></g>
                ))}
                {grenNow.map((g, i) => (
                  <g key={`g${i}`} className={`gren ${g.kind} ${g.state}`} data-testid="replay-grenade">
                    <title>{g.title}</title>
                    {g.state === 'flying' && g.trail && <polyline points={g.trail} className="trail" />}
                    {g.state === 'flying' && <circle cx={g.x} cy={g.y} r={5} className="g" />}
                    {g.state === 'smoke' && <circle cx={g.x} cy={g.y} r={26} className="cloud" />}
                    {g.state === 'burst' && <circle cx={g.x} cy={g.y} r={8 + 30 * g.burst} className="burst" style={{ opacity: 1 - g.burst }} />}
                  </g>
                ))}
                {bomb && (
                  <g className={`replay-bomb ${bomb.kind}`} data-testid="replay-bomb">
                    <title>{`Bomb ${bomb.kind}`}</title>
                    <rect x={bomb.x - 7} y={bomb.y - 5} width={14} height={10} rx={2} />
                    {bomb.kind === 'planted' && <circle cx={bomb.x} cy={bomb.y} r={16} className="pulse" />}
                  </g>
                )}
                {now.filter((n) => n.source === 'estimated').map((n) => (
                  <g key={`e${n.p.name}`} className={`est-area ${sideClass(n.p.team)}`} aria-hidden="true">
                    {n.route && n.route.length > 1 && <polyline points={n.route.map(([x, y]) => `${x},${y}`).join(' ')} className="route" />}
                    <circle cx={n.x} cy={n.y} r={Math.max(12, n.radius ?? 0)} className="uncertainty" style={{ opacity: 0.35 + 0.4 * ((n.confidence ?? 50) / 100) }} />
                  </g>
                ))}
                {now.filter((n) => n.x !== undefined).map((n) => (
                  <g key={n.p.name} className={`dot ${n.source} ${sideClass(n.p.team)}${n.p.recorder ? ' rec' : ''}`} data-testid="replay-dot" data-source={n.source}
                    style={n.source === 'last' ? { opacity: Math.max(0.15, 1 - (n.age ?? 0) / LAST_SEEN_FOR) } : n.source === 'estimated' ? { opacity: 0.45 + 0.45 * ((n.confidence ?? 50) / 100) } : undefined}>
                    <title>{`${n.p.name} · ${STATUS[n.source]}${n.source === 'estimated' ? ` (confidence ${n.confidence} %, probably within ${Math.round(((n.radius ?? 0) / unitPx) * 0.0254)} m${n.held ? ', after he was last seen' : ''}${n.impossible ? ', the known positions are too far apart to walk' : ''})` : ''}${n.age !== undefined ? ` ${Math.round(n.age)} s ago` : ''}${n.weapon ? ` · ${n.weapon}` : ''}`}</title>
                    {n.source === 'dead' ? (
                      <path d={`M${n.x! - 9} ${n.y! - 9}L${n.x! + 9} ${n.y! + 9}M${n.x! + 9} ${n.y! - 9}L${n.x! - 9} ${n.y! + 9}`} className="x" />
                    ) : (
                      <>
                        {n.source === 'heard' && <circle cx={n.x} cy={n.y} r={19} className="ring" />}
                        {n.dir !== undefined && <line x1={n.x} y1={n.y} x2={n.x! + 26 * Math.cos((n.dir * Math.PI) / 180)} y2={n.y! + 26 * Math.sin((n.dir * Math.PI) / 180)} className="view" />}
                        <circle cx={n.x} cy={n.y} r={n.source === 'radar' ? 8 : 11} className="body" />
                        {carrierNow === n.p.name && <rect x={n.x! + 7} y={n.y! + 5} width={12} height={8} rx={1.5} className="carrier" data-testid="replay-carrier"><title>has the bomb</title></rect>}
                      </>
                    )}
                    {names && n.source !== 'dead' && <text x={n.x} y={n.y! - 17} textAnchor="middle" className="label">{n.source === 'estimated' ? '~ ' : ''}{n.p.name}{n.source === 'last' ? ` (${Math.round(n.age ?? 0)} s)` : n.source === 'estimated' ? ` ${n.confidence} %` : ''}</text>}
                  </g>
                ))}
              </svg>
              {feed.length > 0 && (
                <ul className="killfeed" aria-label="Kill feed" data-testid="replay-feed">
                  {feed.map((k, i) => (
                    <li key={i}><span className={`side ${sideClass(k.killerTeam)}`}>{k.killer}</span> <span className="mono">{k.weapon}{k.headshot ? ' ◎' : ''}</span> <span className={`side ${sideClass(k.victimTeam)}`}>{k.victim}</span></li>
                  ))}
                </ul>
              )}
            </div>
            {d.recorder && <RecorderKeys p={d.recorder} t={t} />}
            <div className="replay-time">
              <span className="mono big" data-testid="replay-clock">{clock(t)}</span>
              <span className="note">round {r.round} · {formatLength(t)} in the demo</span>
            </div>
            <div className="replay-scrub">
              <input type="range" min={r.start} max={r.end} step={0.1} value={t} onChange={(e) => { setT(Number(e.target.value)); }} aria-label="Time in the round" data-testid="replay-slider" />
              <div className="timeline replay-marks" aria-hidden="true">
                {r.freezeEnd !== undefined && <span className="freeze" style={{ width: pct(r.freezeEnd) }} />}
                {r.kills.map((k, i) => <span key={i} className={`tick ${sideClass(k.killerTeam)}`} style={{ left: pct(k.time) }} />)}
                {r.bomb.filter((b) => b.kind === 'planted').map((b, i) => <span key={`b${i}`} className="bomb plant" style={{ left: pct(b.time) }}>▲</span>)}
              </div>
            </div>
            <div className="heat-legend" aria-label="Legend">
              <span><svg width="22" height="16" aria-hidden="true"><circle cx="8" cy="8" r="6" className="lg-solid" /><line x1="8" y1="8" x2="20" y2="8" className="lg-view" /></svg> seen (exact, with view direction)</span>
              <span><svg width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="4.5" className="lg-solid" /></svg> on the radar (teammate)</span>
              <span><svg width="20" height="20" aria-hidden="true"><circle cx="10" cy="10" r="9" className="lg-ring" /><circle cx="10" cy="10" r="5" className="lg-solid" /></svg> heard (a sound he made)</span>
              {showEst && r.estimates ? (
                <span><svg width="22" height="22" aria-hidden="true"><circle cx="11" cy="11" r="10" className="lg-unc" /><circle cx="11" cy="11" r="5" className="lg-est" /></svg> estimated (faded, with the area he's probably in and his likely route; % = confidence)</span>
              ) : <span><svg width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="6" className="lg-last" /></svg> last seen (fades)</span>}
              <span><svg width="16" height="12" aria-hidden="true"><rect x="2" y="2" width="12" height="8" rx="1.5" className="carrier" /></svg> has the bomb</span>
              <span><svg width="44" height="16" aria-hidden="true"><circle cx="7" cy="8" r="4" className="lg-he" /><circle cx="22" cy="8" r="4" className="lg-flash" /><circle cx="37" cy="8" r="6" className="lg-smoke" /></svg> HE · flash · smoke grenade (smoke size approximate)</span>
              <span>✕ dead · <span className="side t">orange</span> {tagT} · <span className="side ct">blue</span> {tagCT}</span>
            </div>
            <span className="note">
              {r.recording === 'POV' ? "A player's demo shows what the recorder knew: teammates on the radar, enemies only when he saw or heard them." : 'An HLTV demo sees every player.'}
              {r.estimates ? ' Estimates follow the walkable routes of the map at the speed of the weapon in hand; tested on Set 1 they were within about 3 m half the time, and the shaded area holds the real position about 4 times in 5.' : " Estimated positions need this demo's map file."}
              {' '}Space = play/pause, ← → = 5 s.
            </span>
          </>
        )}
      </section>

      <div className="heat-side">
        <section className="card" aria-labelledby="rp-players-h" data-testid="replay-players">
          <h2 id="rp-players-h">Players</h2>
          <ul className="replay-players">
            {now.map((n) => (
              <li key={n.p.name} className={n.source === 'dead' ? 'dead' : ''}>
                <span className={`side ${sideClass(n.p.team)}`}>{n.p.name}</span>
                <span className="note">{STATUS[n.source]}{n.source === 'estimated' ? ` ${n.confidence} %` : ''}{n.age !== undefined ? ` ${Math.round(n.age)} s ago` : ''}{n.weapon && n.source !== 'dead' ? ` · ${n.weapon}` : ''}{carrierNow === n.p.name && n.source !== 'dead' ? ' · has the bomb' : ''}</span>
              </li>
            ))}
          </ul>
        </section>
        <section className="card" aria-labelledby="rp-events-h" data-testid="replay-events">
          <h2 id="rp-events-h">Round events</h2>
          {events.length === 0 ? <p className="note">No kills or bomb events in this round.</p> : (
            <ul className="replay-events">
              {events.map((e, i) => (
                <li key={i} className={e.time <= t ? 'past' : ''}>
                  <button type="button" className="log-time mono" onClick={() => { jump(e.time - 3); }} title="Go to 3 s before this">{clock(e.time)}</button>
                  <span><span className={`side ${sideClass(e.team)}`}>{e.text}</span> <span className="note">{e.sub}</span></span>
                </li>
              ))}
            </ul>
          )}
          <span className="note">Click a time to go to just before it.</span>
        </section>
      </div>
    </div>
  );
}

/** 5.n: the recorder's keys, health and money at this moment (drawn here, never into the game). */
function RecorderKeys({ p, t }: { p: NonNullable<DemoDetails['recorder']>; t: number }) {
  const held = new Set(p.keys.filter(([, a, b]) => a <= t && t <= b).map(([k]) => k));
  const hp = p.health.filter(([ht]) => ht <= t).at(-1)?.[1];
  const cash = p.money.filter(([mt]) => mt <= t).at(-1)?.[1];
  const weapon = p.weapons.filter(([wt]) => wt <= t).at(-1)?.[1];
  // Plain text for screen readers ("W held"); aria-pressed is only allowed on buttons (4.8 audit).
  const k = (name: string, label: string, wide = false) => <span className={`key${held.has(name) ? ' down' : ''}${wide ? ' wide' : ''}`}>{label}{held.has(name) && <span className="visually-hidden"> held</span>}</span>;
  return (
    <div className="rec-keys" aria-label={`${p.name}'s keys`} data-testid="replay-keys">
      <span className="note">{p.name}</span>
      <span className="wasd">{k('forward', 'W')}<br />{k('moveleft', 'A')}{k('back', 'S')}{k('moveright', 'D')}</span>
      <span className="wasd">{k('jump', 'Jump', true)}{k('duck', 'Duck', true)}{k('speed', 'Walk', true)}</span>
      <span className="wasd">{k('attack', 'Fire', true)}{k('attack2', 'Alt', true)}{k('reload', 'Reload', true)}</span>
      <span className="mono note">{hp !== undefined ? `${hp} HP` : ''}{cash !== undefined ? ` · $${cash}` : ''}{weapon ? ` · ${weapon}` : ''}</span>
    </div>
  );
}
