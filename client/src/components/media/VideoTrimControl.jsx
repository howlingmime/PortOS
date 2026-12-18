import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Scissors } from '../icons';

// Frame stepping still needs a rate when a clip recorded none; the server
// snaps the chosen time to the clip's real frame grid either way.
const FALLBACK_FPS = 24;
const MIN_KEPT_FRAMES = 2;

// The frame on screen at `sec`: frame n spans [n, n + 1) / fps.
const frameAt = (sec, rate) => Math.floor((Number(sec) || 0) * rate + 1e-6);

// The clip's last frame index, or Infinity before its duration is known.
const lastFrameOf = (el, rate) => (Number.isFinite(el?.duration) && el.duration > 0
  ? Math.max(0, Math.ceil(el.duration * rate - 1e-6) - 1) : Infinity);

const formatSec = (sec) => `${Math.max(0, sec).toFixed(2)}s`;

// Pick a frame on a playing clip and keep the clip from it ("Start clip here"),
// up to and including it ("End clip here"), or mark an [In, Out] range and save
// it as a separate derived cut ("Save cut"). The original clip is untouched.
export default function VideoTrimControl({ videoRef, fps, onTrim, sourceKey, disabled = false }) {
  const rate = Number(fps) > 0 ? Number(fps) : FALLBACK_FPS;
  const [frame, setFrame] = useState(0);
  const [lastFrame, setLastFrame] = useState(Infinity);
  const [inFrame, setInFrame] = useState(null);
  const [outFrame, setOutFrame] = useState(null);
  const [saving, setSaving] = useState(null);
  const [error, setError] = useState(null);

  // Reset range selection whenever the clip swaps.
  useEffect(() => {
    setInFrame(null);
    setOutFrame(null);
    setError(null);
  }, [sourceKey]);

  // The ref is filled at commit, so it is read here rather than during render.
  useEffect(() => {
    const video = videoRef?.current;
    if (!video) return undefined;
    const sync = () => {
      setFrame(frameAt(video.currentTime, rate));
      setLastFrame(lastFrameOf(video, rate));
    };
    sync();
    const events = ['timeupdate', 'seeked', 'loadedmetadata', 'durationchange'];
    for (const name of events) video.addEventListener(name, sync);
    return () => { for (const name of events) video.removeEventListener(name, sync); };
  }, [videoRef, rate, sourceKey]);

  const seekToFrame = (target) => {
    const el = videoRef?.current;
    if (!el) return;
    el.pause();
    const clamped = Math.min(lastFrameOf(el, rate), Math.max(0, target));
    // Aim at the middle of the frame so a rounding seek can't land on its neighbour.
    el.currentTime = (clamped + 0.5) / rate;
    setFrame(clamped);
  };

  const step = (delta) => {
    const el = videoRef?.current;
    if (!el) return;
    seekToFrame(frameAt(el.currentTime, rate) + delta);
  };

  const runTrim = async (tag, range) => {
    const el = videoRef?.current;
    if (!el || saving) return;
    el.pause();
    setSaving(tag);
    setError(null);
    await Promise.resolve(onTrim(range))
      .then(() => {
        setInFrame(null);
        setOutFrame(null);
      })
      .catch((err) => setError(err?.message || 'Trim failed'))
      .finally(() => setSaving(null));
  };

  const trim = (edge) => {
    const el = videoRef?.current;
    if (!el || saving) return;
    // Send exact frame boundaries so the server's snap lands on this frame:
    // a start keeps this frame, an end keeps it as the last one.
    const current = frameAt(el.currentTime, rate);
    const range = edge === 'start' ? { startSec: current / rate } : { endSec: (current + 1) / rate };
    void runTrim(edge, range);
  };

  const hasRange = inFrame !== null || outFrame !== null;
  const effectiveStart = inFrame ?? 0;
  const effectiveEndExclusive = outFrame !== null ? outFrame + 1 : (Number.isFinite(lastFrame) ? lastFrame + 1 : null);
  const trimsStart = effectiveStart >= 1;
  const trimsEnd = outFrame !== null && outFrame < lastFrame;
  const keptFrames = effectiveEndExclusive !== null ? effectiveEndExclusive - effectiveStart : Infinity;
  const canSaveRange = hasRange && (trimsStart || trimsEnd) && keptFrames >= MIN_KEPT_FRAMES;

  const saveRangeCut = () => {
    if (!canSaveRange || saving) return;
    const range = {
      ...(trimsStart ? { startSec: effectiveStart / rate } : {}),
      ...(trimsEnd ? { endSec: (outFrame + 1) / rate } : {}),
    };
    void runTrim('range', range);
  };

  const handleSetIn = () => {
    setError(null);
    setInFrame(frame);
    if (outFrame !== null && outFrame < frame + MIN_KEPT_FRAMES - 1) setOutFrame(null);
  };

  const handleSetOut = () => {
    setError(null);
    setOutFrame(frame);
    if (inFrame !== null && frame < inFrame + MIN_KEPT_FRAMES - 1) setInFrame(null);
  };

  const handleSecInput = (which, raw) => {
    setError(null);
    if (raw === '') {
      if (which === 'in') setInFrame(null);
      else setOutFrame(null);
      return;
    }
    const sec = Number(raw);
    if (!Number.isFinite(sec) || sec < 0) return;
    const maxFrame = Number.isFinite(lastFrame) ? lastFrame : Infinity;
    if (which === 'in') {
      const next = Math.min(maxFrame, Math.round(sec * rate));
      setInFrame(next);
      seekToFrame(next);
    } else {
      // End seconds is exclusive duration (e.g. 4.0s keeps frames 0..95 at 24fps).
      const exclusive = Math.round(sec * rate);
      const inclusive = Math.min(maxFrame, Math.max(0, exclusive - 1));
      setOutFrame(inclusive);
      seekToFrame(inclusive);
    }
  };

  const busy = disabled || !!saving;
  const buttonClass = 'min-h-[44px] flex items-center gap-1.5 px-2 rounded bg-port-border text-sm text-port-text disabled:opacity-50';
  const durationKnown = Number.isFinite(lastFrame);
  const totalSec = durationKnown ? (lastFrame + 1) / rate : null;
  const rangeStartSec = effectiveStart / rate;
  const rangeEndSec = effectiveEndExclusive !== null ? effectiveEndExclusive / rate : null;

  return (
    <div className="w-full space-y-2">
      <div className="w-full flex flex-wrap items-center gap-2">
        <button type="button" aria-label="Previous frame" disabled={busy} onClick={() => step(-1)}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded bg-port-border text-white disabled:opacity-50">
          <ChevronLeft className="w-4 h-4" />
        </button>
        <span className="text-xs text-gray-300 tabular-nums min-w-[4.5rem] text-center">Frame {frame}</span>
        <button type="button" aria-label="Next frame" disabled={busy} onClick={() => step(1)}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded bg-port-border text-white disabled:opacity-50">
          <ChevronRight className="w-4 h-4" />
        </button>
        <span className="text-[11px] text-gray-400 tabular-nums">
          {formatSec(frame / rate)}{totalSec !== null ? ` / ${formatSec(totalSec)}` : ''}
        </span>
      </div>

      <div className="w-full flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy || frame < 1} onClick={() => trim('start')} className={buttonClass}>
          <Scissors className="w-3.5 h-3.5" /> {saving === 'start' ? 'Trimming…' : 'Start clip here'}
        </button>
        <button type="button" disabled={busy || frame >= lastFrame} onClick={() => trim('end')} className={buttonClass}>
          <Scissors className="w-3.5 h-3.5 -scale-x-100" /> {saving === 'end' ? 'Trimming…' : 'End clip here'}
        </button>
      </div>

      <div className="w-full border-t border-port-border/60 pt-2 space-y-1.5">
        <span className="block text-[11px] text-gray-400">Or select a range to save as a separate cut (keeps original):</span>
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" disabled={busy} onClick={handleSetIn}
            className="min-h-[36px] px-2 rounded border border-port-border bg-port-card text-xs text-gray-200 hover:border-port-accent disabled:opacity-50">
            Set In ({formatSec(frame / rate)})
          </button>
          <button type="button" disabled={busy} onClick={handleSetOut}
            className="min-h-[36px] px-2 rounded border border-port-border bg-port-card text-xs text-gray-200 hover:border-port-accent disabled:opacity-50">
            Set Out ({formatSec((frame + 1) / rate)})
          </button>
          <label className="inline-flex items-center gap-1 text-[11px] text-gray-400">
            <span>In</span>
            <input
              type="number"
              aria-label="Cut start seconds"
              min="0"
              max={totalSec ?? undefined}
              step="0.1"
              disabled={busy}
              value={inFrame !== null ? Number((inFrame / rate).toFixed(2)) : ''}
              placeholder="0"
              onChange={(e) => handleSecInput('in', e.target.value)}
              className="w-16 rounded border border-port-border bg-port-card px-1.5 py-1 text-xs text-white tabular-nums"
            />
          </label>
          <label className="inline-flex items-center gap-1 text-[11px] text-gray-400">
            <span>Out</span>
            <input
              type="number"
              aria-label="Cut end seconds"
              min="0"
              max={totalSec ?? undefined}
              step="0.1"
              disabled={busy}
              value={outFrame !== null ? Number(((outFrame + 1) / rate).toFixed(2)) : ''}
              placeholder={totalSec !== null ? totalSec.toFixed(1) : 'end'}
              onChange={(e) => handleSecInput('out', e.target.value)}
              className="w-16 rounded border border-port-border bg-port-card px-1.5 py-1 text-xs text-white tabular-nums"
            />
          </label>
        </div>
        {hasRange && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-gray-300 tabular-nums">
              Cut: {formatSec(rangeStartSec)} → {rangeEndSec !== null ? formatSec(rangeEndSec) : 'end'}
              {rangeEndSec !== null && rangeEndSec > rangeStartSec ? ` (${formatSec(rangeEndSec - rangeStartSec)})` : ''}
            </span>
            <button type="button" disabled={busy || !canSaveRange} onClick={saveRangeCut}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-2.5 rounded bg-port-accent text-xs font-medium text-white hover:bg-port-accent/90 disabled:opacity-50">
              <Scissors className="w-3.5 h-3.5" /> {saving === 'range' ? 'Saving cut…' : 'Save cut'}
            </button>
            <button type="button" disabled={busy} onClick={() => { setInFrame(null); setOutFrame(null); }}
              className="text-[11px] text-gray-400 hover:text-white underline disabled:opacity-50">
              Clear
            </button>
          </div>
        )}
      </div>

      {error && <p role="alert" className="w-full text-xs text-port-error">{error}</p>}
    </div>
  );
}
