// Timing analytics: every judged press's signed distance from the nearest beat.
// Pure (no DOM): the HUD draws what stats() returns, main persists entries.
//
// Sign convention: negative = early, positive = late. `offMs` is what the game
// judged (after latency compensation and the audio offset), `rawMs` is the same
// press measured against the scheduling clock with no compensation at all.

export const TIMING_KEEP = 400; // entries kept across runs

/** one press: beat-time offsets (fractions of a beat), seconds per beat, window, audio offset then */
export function timingEntry({ off, raw, spb, win, ok, offsetMs = 0 }) {
  return {
    off: +off.toFixed(4), offMs: Math.round(off * spb * 1000), rawMs: Math.round(raw * spb * 1000),
    win: +win.toFixed(4), winMs: Math.round(win * spb * 1000), ok: !!ok, at: offsetMs,
  };
}

const median = (xs) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * Summary of a list of entries. `offsetMs` is the audio offset in force now:
 * entries recorded under another offset are shifted as if judged now (raising
 * the offset by N ms makes every press read N ms earlier).
 */
export function timingStats(entries, offsetMs = 0, bins = 24) {
  const es = entries.map((e) => {
    const shift = offsetMs - (e.at || 0);
    const offMs = e.offMs - shift;
    const spbMs = e.winMs && e.win ? e.winMs / e.win : 0;
    const off = spbMs ? offMs / spbMs : e.off;
    return { ...e, offMs, off, ok: spbMs ? Math.abs(off) <= e.win : e.ok };
  });
  const n = es.length;
  const hits = es.filter((e) => e.ok).length;
  const near = es.filter((e) => !e.ok && Math.abs(e.off) <= 1.5 * e.win);
  const pct = (k, of) => (of ? Math.round((100 * k) / of) : 0);
  const hist = new Array(bins).fill(0);
  for (const e of es) hist[Math.min(bins - 1, Math.max(0, Math.floor((e.off + 0.5) * bins)))]++;
  const medMs = Math.round(median(es.map((e) => e.offMs)));
  const meanMs = n ? Math.round(es.reduce((a, e) => a + e.offMs, 0) / n) : 0;
  return {
    n, hits, offbeat: n - hits,
    near: { n: near.length, early: pct(near.filter((e) => e.off < 0).length, near.length), late: pct(near.filter((e) => e.off > 0).length, near.length) },
    early: pct(es.filter((e) => e.off < 0).length, n), late: pct(es.filter((e) => e.off > 0).length, n),
    meanMs, medianMs: medMs, rawMedianMs: Math.round(median(es.map((e) => e.rawMs))),
    win: median(es.map((e) => e.win)) || 0, hist, offs: es.map((e) => e.off),
    suggestMs: timingSuggestion(n, medMs),
  };
}

/** ms to add to the audio offset, or 0: needs 12+ presses and a median more than 15 ms off */
export function timingSuggestion(n, medianMs) {
  if (n < 12 || Math.abs(medianMs) <= 15) return 0;
  return Math.round(medianMs / 5) * 5;
}
