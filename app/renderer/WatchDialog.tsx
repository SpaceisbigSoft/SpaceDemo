// Watch dialog (plan 4.5, mockup screen 3): what will happen, the speed (only for map-change demos), keep-the-copy,
// then progress: fixing → starting → playing → done. Plan 3.4: the guide to the game's own demo panel.
import { useEffect, useRef, useState } from 'react';
import type { LibraryDemo, WatchInfo, WatchProgress } from '../shared/api.js';
import { formatLength, formatVoice } from './format.js';

const SPEEDS = [0.5, 1, 2, 4];
const speedLabel = (s: number) => (s === 0.5 ? '×½' : `×${s}`);

export function WatchDialog({ demo, onClose }: { demo: LibraryDemo; onClose: () => void }) {
  const [info, setInfo] = useState<WatchInfo | { error: string } | undefined>();
  const [speed, setSpeed] = useState(1);
  const [keep, setKeep] = useState(false);
  const [progress, setProgress] = useState<WatchProgress | undefined>();
  const [running, setRunning] = useState(false);
  // F6: adding a CS2 version (once per version): its progress, then the result shown above the Watch button.
  const [adding, setAdding] = useState(false);
  const [addMsg, setAddMsg] = useState<WatchProgress | undefined>();
  const ref = useRef<HTMLElement>(null);

  useEffect(() => { void window.spacedemo.getWatchInfo(demo.key).then(setInfo); }, [demo.key]);
  useEffect(() => window.spacedemo.onWatchProgress((p) => {
    if (p.key !== demo.key) return;
    if (p.stage === 'copying') setAddMsg(p); else setProgress(p);
  }), [demo.key]);

  const addBuild = async () => {
    setAdding(true);
    const r = await window.spacedemo.addCs2Build(demo.key);
    setAddMsg(r);
    setAdding(false);
    setInfo(await window.spacedemo.getWatchInfo(demo.key));
  };
  useEffect(() => { ref.current?.focus(); }, []);

  const start = async () => {
    setRunning(true);
    const p = await window.spacedemo.watch(demo.key, { speed, keepCopy: keep });
    setProgress((cur) => (cur && cur.stage === 'done' ? cur : p));
    setRunning(false);
  };

  const i = demo.info;
  const w = info && !('error' in info) ? info : undefined;
  const busy = running || adding || progress?.stage === 'fixing' || progress?.stage === 'starting';
  const cs2 = w?.cs2;

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <section
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="watch-h"
        tabIndex={-1}
        className="modal"
        data-testid="watch-dialog"
        onKeyDown={(e) => { if (e.key === 'Escape' && !busy) onClose(); }}
      >
        <div className="modal-head">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <h1 id="watch-h">Watch {demo.name}</h1>
            <span style={{ color: 'var(--text-2)' }}>
              {i && <><span className="mono">{i.map}</span> · {formatLength(i.seconds)}{i.talkBursts > 0 ? ` · voice ${formatVoice(demo)}` : ''}</>}
            </span>
          </div>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose} disabled={busy}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>

        {!info && <p className="note">Checking…</p>}
        {info && 'error' in info && <p className="problem" role="alert">{info.error}</p>}

        {w && !progress && (
          <>
            {w.needsFix && (
              <div className="callout" data-testid="watch-fix-note">
                <strong>Fixed first (a few seconds)</strong>
                <span>Repaired, converted for today's CS 1.6 and the original voice put back as Steam voice. Your original isn't changed; the fixed copy is saved as <span className="mono">{w.fixedCopy}</span>.</span>
              </div>
            )}
            {!w.needsFix && w.fixedCopy && <p className="note">Uses the fixed copy made earlier: <span className="mono">{w.fixedCopy}</span></p>}

            {cs2 && cs2.playsIn && (
              <div className="callout info" data-testid="watch-cs2">
                <strong>Plays in CS2 {cs2.build}{cs2.playsIn === "Steam's CS2" ? " (Steam's CS2)" : ''}</strong>
                <span>
                  {cs2.playsIn === "Steam's CS2" ? 'Steam starts your normal CS2 with the demo.' : <>SpaceDemo starts your copy of that version in <span className="mono">{cs2.playsIn}</span>; your normal CS2 stays as it is.</>}
                  {' '}In the game, press <kbd>Shift</kbd>+<kbd>F2</kbd> for the demo controls: timeline, pause and speed.
                </span>
              </div>
            )}
            {cs2?.setup && (
              <div className="callout" data-testid="watch-cs2-setup">
                <strong>{cs2.playsIn ? `Keep CS2 ${cs2.build} as its own copy` : `Add CS2 ${cs2.build} once`}</strong>
                <span>{cs2.playsIn
                  ? <>Steam's CS2 is on {cs2.build} right now. Press Add to keep this version as its own copy (about 60 GB) in <span className="mono">{cs2.setup.folder}</span>; then you can switch Steam back to "Default Public Version" and still watch these demos with one click.</>
                  : <>This demo was recorded on CS2 {cs2.build}, and only that version shows it fully (today's CS2 leaves out the guns and players). SpaceDemo keeps it as its own copy (about 60 GB) in <span className="mono">{cs2.setup.folder}</span>, so your normal CS2 is never switched. {cs2.setup.commands.length > 0 ? 'Do one of these, then press Add:' : 'To add it:'}</>}</span>
                {!cs2.playsIn && cs2.setup.commands.length === 0 && (
                  <span>In Steam, right-click Counter-Strike 2 → Properties → Game Versions &amp; Betas, choose <strong>{cs2.build}</strong> and let it finish. Then press <strong>Check again</strong> and <strong>Add</strong>. After adding, switch Steam back to "Default Public Version".</span>
                )}
                {!cs2.playsIn && cs2.setup.commands.length > 0 && <ol>
                  {cs2.setup.commands.length > 0 && (
                    <li>
                      Download it: open Steam's console (type <span className="mono">steam://open/console</span> in your web browser's address bar), paste these lines one by one and wait until Steam says each download is complete:
                      <pre className="mono" data-testid="watch-cs2-commands">{cs2.setup.commands.join('\n')}</pre>
                      <button type="button" className="btn small" onClick={() => void navigator.clipboard.writeText(cs2.setup!.commands.join('\n'))}>Copy the lines</button>
                    </li>
                  )}
                  <li>Or: in Steam, right-click Counter-Strike 2 → Properties → Game Versions &amp; Betas, choose <strong>{cs2.build}</strong> and let it finish. After adding, switch it back to "Default Public Version".</li>
                </ol>}
                <span className="note" role="status" aria-live="polite" data-testid="watch-cs2-ready">
                  {cs2.setup.steamIsOnIt ? `Ready: Steam's CS2 is on ${cs2.build} now.`
                    : cs2.setup.downloaded ? 'Ready: Steam\'s download is complete.'
                    : cs2.setup.steamUpdating ? `Not ready yet: Steam is still downloading CS2${cs2.setup.steamPatch ? ` (its files are ${cs2.setup.steamPatch} so far)` : ''}. Wait until it finishes, then press Check again.`
                    : `Not ready yet: Steam's CS2 is on ${cs2.setup.steamPatch ?? 'another version'}, not ${cs2.build}${cs2.setup.commands.length ? ', and nothing is downloaded' : ''}.`}
                  {' '}(checked {new Date(cs2.setup.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })})
                </span>
                <div className="modal-actions">
                  <button type="button" className="btn" onClick={() => void window.spacedemo.getWatchInfo(demo.key).then(setInfo)} disabled={adding}>Check again</button>
                  <button type="button" className="btn primary" onClick={() => void addBuild()} disabled={adding || !(cs2.setup.steamIsOnIt || cs2.setup.downloaded)} data-testid="watch-cs2-add">Add CS2 {cs2.build}</button>
                </div>
              </div>
            )}
            {addMsg && <p className={addMsg.stage === 'error' ? 'problem' : 'note'} role="status" aria-live="polite" data-testid="watch-cs2-add-msg">{addMsg.message}</p>}

            {!cs2 && (
            <div className="callout info" data-testid="watch-guide">
              {w.mode === 'viewdemo' ? (
                <>
                  <strong>How it plays: with the game's demo panel</strong>
                  <span>This demo stays on one map, so it opens in <strong>viewdemo</strong>. In the game, press <kbd>~</kbd> to open the console: the demo panel appears next to it. Drag the timeline, pause and play, and change the speed from ×¼ to ×4. Press <kbd>~</kbd> again to watch.</span>
                </>
              ) : (
                <>
                  <strong>How it plays: playdemo</strong>
                  <span>This demo changes map ({w.maps.join(' → ')}), so it plays with <strong>playdemo</strong>. The game's demo panel doesn't work then, so choose the speed here before starting.</span>
                </>
              )}
            </div>
            )}

            {!cs2 && (
            <fieldset className="plain-fieldset">
              <legend>Speed at start</legend>
              <div className="choice-row">
                {SPEEDS.map((s) => (
                  <label key={s} className="choice">
                    <input type="radio" name="speed" checked={speed === s} disabled={w.mode === 'viewdemo'} onChange={() => setSpeed(s)} />
                    {speedLabel(s)}
                  </label>
                ))}
              </div>
              {w.mode === 'viewdemo' && <span className="note">Only for demos that change map. For this demo, use the panel.</span>}
            </fieldset>
            )}

            <label className="check-row">
              <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
              <span><span>Keep the copy in the game folder afterwards</span><span className="note">Normally it's removed from {cs2 ? 'csgo' : 'cstrike'}\cdf_test when you close the game.</span></span>
            </label>

            {w.warnings.map((x) => <p key={x} className="warn" role="note">{x}</p>)}
            {w.problems.map((x) => <p key={x} className="problem" role="alert">{x}</p>)}

            <div className="modal-foot">
              {cs2 ? (
                <>
                  <span>CS2 starts with -insecure (VAC off) and only plays the demo, offline. Nothing in CS2 is changed, and your original demo isn't changed.</span>
                  <span>If CS2 is already open, close it first.</span>
                </>
              ) : (
                <>
                  <span>Steam starts {w.gameName === 'CS 1.6' ? 'Counter-Strike' : w.gameName} with -insecure (VAC off). Nothing is added to the game, and your original demo isn't changed.</span>
                  <span>If Counter-Strike is already open, close it first: Steam won't hand it a new demo.</span>
                </>
              )}
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={onClose}>Cancel</button>
              <button type="button" className="btn primary" onClick={() => void start()} disabled={w.problems.length > 0 || running} data-testid="watch-start">
                <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4v16l13-8z" fill="currentColor" /></svg>
                {w.needsFix ? 'Fix and watch' : `Watch in ${w.gameName}`}
              </button>
            </div>
          </>
        )}

        {progress && (
          <div className="watch-progress" role="status" aria-live="polite" data-testid="watch-progress" data-stage={progress.stage}>
            <p className={progress.stage === 'error' ? 'problem' : ''}>{progress.message}</p>
            {progress.done && progress.done.length > 0 && (
              <ul className="health">{progress.done.map((x) => <li key={x}>✓ {x}</li>)}</ul>
            )}
            {progress.notes && progress.notes.length > 0 && (
              <ul className="health">{progress.notes.map((x) => <li key={x} className="note">Note: {x}</li>)}</ul>
            )}
            {progress.stage === 'playing' && <p className="note">Enjoy the demo. You can close this window; SpaceDemo tidies up when the game closes.</p>}
            <div className="modal-actions">
              <button type="button" className="btn" onClick={onClose} disabled={busy}>{progress.stage === 'error' ? 'Close' : 'Done'}</button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
