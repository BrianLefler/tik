// DOM heads-up display, overlays and tutorial hints.
const $ = (id) => document.getElementById(id);

export class HUD {
  constructor() {
    this.el = {
      hud: $('hud'), meter: $('meter'), fill: $('meter-fill'), bpm: $('bpm'), combo: $('combo'),
      hint: $('hint'), title: $('title'), dead: $('dead'), deadTitle: $('dead-title'),
      deadSub: $('dead-sub'), win: $('win'), winStats: $('win-stats'),
    };
    this.lastHint = '';
    this.hintStage = 0;
    this.lastBpm = -1;
    this.lastCombo = -1;
    this.lastHunger = -1;
    const touch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    this.touch = touch;
    this.sides = false; // set by main: forward view maps taps to screen sides
    this.up = touch ? '<b>tap top</b>' : '<b>↑</b>';
    this.down = touch ? '<b>tap bottom</b>' : '<b>↓</b>';
    this.tut = { moved: false, ate: false, jumpHint: false, jumped: false, startBeat: null };
  }

  /** brief centred notice (settings changes etc.) */
  flash(text) {
    let el = document.getElementById('notice');
    if (!el) { el = document.createElement('div'); el.id = 'notice'; document.body.appendChild(el); }
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(this._noticeT);
    this._noticeT = setTimeout(() => el.classList.remove('show'), 1400);
  }

  /** the song name, briefly, at the top-right edge */
  showTrack(name) {
    let el = document.getElementById('track');
    if (!el) { el = document.createElement('div'); el.id = 'track'; document.body.appendChild(el); }
    el.innerHTML = '<small>now playing</small>';
    el.appendChild(document.createTextNode(name));
    el.classList.add('show');
    clearTimeout(this._trackT);
    this._trackT = setTimeout(() => el.classList.remove('show'), 4500);
  }

    showTitle(v) { this.el.title.classList.toggle('hidden', !v); this.el.hud.classList.toggle('hidden', v); }

  handleEvents(events, sim, project) {
    for (const e of events) {
      switch (e.type) {
        // feedback for moves and meals is all in-world (renderer); the HUD only tracks the tutorial
        case 'judge': if (e.grade !== 'miss') this.tut.moved = true; break;
        case 'eat': this.tut.ate = true; break;
        case 'jumpEnter': this.tut.jumpHint = true; break;
        case 'launch': this.tut.jumped = true; break;
        case 'death': {
          if (this.timing) { const t = this.timing(); this.showTiming('dead-timing', t.stats, t.offsetMs, null, true); }
          const t = { blowfish: ['BLOWN UP', 'A blowfish. Red means death.'], predator: ['DEVOURED', 'A bigger shark. Red means death.'], starved: ['STARVED', 'Keep eating — the meter drains slowly.'] }[e.cause] || ['LOST', ''];
          this.el.deadTitle.textContent = t[0];
          this.el.deadSub.textContent = t[1] + ' Back to the first storm…';
          this.el.dead.classList.remove('hidden');
          break;
        }
        case 'restart':
          this.el.dead.classList.add('hidden');
          break;
        case 'sated': this.el.meter.classList.add('sated'); break;
        case 'ascent': this.el.hud.classList.add('leaving'); break;
      }
    }
  }

  /**
   * Timing summary: counts, early / late split, mean and median offset, a strip
   * plot of every press across the beat with the window marked, and (12+ presses,
   * median > 15 ms off) a one-tap offset fix. `compact`: strip and one line only.
   */
  showTiming(id, st, offsetMs, onShift, compact = false) {
    const el = document.getElementById(id);
    if (!el) return;
    if (!st.n) { el.innerHTML = '<div class="tm-empty">No presses recorded yet.</div>'; return; }
    const W = 300, H = 46, x = (f) => ((f + 0.5) * W).toFixed(1);
    const w = st.win, pw = w * 0.4;
    let dots = '';
    st.offs.forEach((f, i) => {
      const y = 8 + ((i * 7919) % 29);
      const hit = Math.abs(f) <= w;
      dots += `<circle cx="${x(Math.max(-0.5, Math.min(0.5, f)))}" cy="${y}" r="2.2" fill="${hit ? '#7fe6f5' : '#ff8a5c'}" opacity="0.8"/>`;
    });
    const maxH = Math.max(1, ...st.hist);
    const bw = W / st.hist.length;
    const bars = st.hist.map((h, i) => `<rect x="${(i * bw).toFixed(1)}" y="${(H - 2 - (h / maxH) * 12).toFixed(1)}" width="${(bw - 1).toFixed(1)}" height="${((h / maxH) * 12).toFixed(1)}" fill="#e8dcc4" opacity="0.35"/>`).join('');
    const medF = st.offs.length ? [...st.offs].sort((a, b) => a - b)[st.offs.length >> 1] : 0;
    const svg = `<svg class="tm-strip" viewBox="0 0 ${W} ${H + 12}" preserveAspectRatio="none">
      <rect x="${x(-w)}" y="2" width="${(2 * w * W).toFixed(1)}" height="${H - 2}" fill="#7fe6f5" opacity="0.10"/>
      <rect x="${x(-pw)}" y="2" width="${(2 * pw * W).toFixed(1)}" height="${H - 2}" fill="#7fe6f5" opacity="0.14"/>
      ${bars}
      <line x1="${x(0)}" x2="${x(0)}" y1="0" y2="${H}" stroke="#fff" stroke-width="1" opacity="0.7"/>
      <line x1="${x(medF)}" x2="${x(medF)}" y1="0" y2="${H}" stroke="#ffd36a" stroke-width="1.5" stroke-dasharray="3 2"/>
      ${dots}
      <text x="2" y="${H + 10}" font-size="9" fill="#a99">← early</text>
      <text x="${W / 2}" y="${H + 10}" font-size="9" fill="#a99" text-anchor="middle">beat</text>
      <text x="${W - 2}" y="${H + 10}" font-size="9" fill="#a99" text-anchor="end">late →</text>
    </svg>`;
    const ms = (v) => (v > 0 ? '+' : '') + v + ' ms';
    const line = `${st.n} presses · ${st.hits} on the beat · ${st.offbeat} off · median ${ms(st.medianMs)}`;
    if (compact) { el.innerHTML = svg + `<div class="tm-line">${line}</div>`; return; }
    const rows = [
      ['PRESSES', `${st.n} (${st.hits} on the beat, ${st.offbeat} off)`],
      ['EARLY / LATE', `${st.early}% / ${st.late}%`],
      ['NEAR MISSES', st.near.n ? `${st.near.n}: ${st.near.early}% early, ${st.near.late}% late` : 'none'],
      ['MEAN / MEDIAN', `${ms(st.meanMs)} / ${ms(st.medianMs)}`],
      ['UNCOMPENSATED', `median ${ms(st.rawMedianMs)}`],
    ];
    let html = svg + `<div class="stats tm-stats">${rows.map(([k, v]) => `<div>${k}</div><div>${v}</div>`).join('')}</div>`;
    if (st.suggestMs && onShift) {
      const n = Math.abs(st.suggestMs);
      html += `<div class="tm-suggest">Your presses land ~${n} ms ${st.suggestMs > 0 ? 'late' : 'early'}. <button class="pill tm-fix">SHIFT TIMING ${st.suggestMs > 0 ? '+' : '−'}${n} ms</button></div>`;
    }
    el.innerHTML = html;
    const b = el.querySelector('.tm-fix');
    if (b) b.addEventListener('pointerdown', (e) => { e.stopPropagation(); onShift(st.suggestMs); if (this.timing) { const t = this.timing(); this.showTiming(id, t.stats, t.offsetMs, t.onShift); } });
  }

  showWin(s) {
    if (this.timing) { const t = this.timing(); this.showTiming('win-timing', t.stats, t.offsetMs, t.onShift); }
    const mm = Math.floor(s.seconds / 60), ss = Math.floor(s.seconds % 60).toString().padStart(2, '0');
    const rows = [
      ['TIME', `${mm}:${ss}`], ['BEATS', s.beats], ['BEST COMBO', s.bestCombo], ['STORMS VISITED', s.storms],
      ['MEALS', s.eaten], ['DEATHS', s.deaths],
    ];
    this.el.winStats.innerHTML = rows.map(([k, v]) => `<div>${k}</div><div>${v}</div>`).join('');
    this.el.win.classList.remove('hidden');
    this.el.win.classList.add('fadein');
    this.el.hud.classList.add('hidden');
    this.el.hint.classList.remove('show');
  }
  hideWin() {
    this.el.win.classList.add('hidden'); this.el.win.classList.remove('fadein');
    this.el.hud.classList.remove('hidden', 'leaving');
    this.el.meter.classList.remove('sated');
  }

  update(sim) {
    const bpm = Math.round(sim.effBpm);
    if (bpm !== this.lastBpm) { this.el.bpm.textContent = bpm; this.lastBpm = bpm; }
    if (sim.combo !== this.lastCombo) {
      this.el.combo.innerHTML = sim.combo >= 2 ? `${sim.combo}<small> COMBO</small>` : '';
      this.lastCombo = sim.combo;
    }
    const h = Math.round(sim.hunger * 1000);
    if (h !== this.lastHunger) {
      this.el.fill.style.width = (sim.hunger * 100).toFixed(1) + '%';
      this.el.meter.classList.toggle('low', sim.hunger < 0.12 && !sim.sated);
      this.lastHunger = h;
    }
    this.updateHint(sim);
  }

  updateHint(sim) {
    let hint = '';
    const p = sim.player;
    const t = this.tut;
    if (t.startBeat === null) t.startBeat = sim.beat;
    const inFirst = sim.activeId === '0,0' && sim.visited.size === 1;
    const sides = this.touch && this.sides;
    const up = sides ? '<b>tap the outer side</b>' : this.up, down = sides ? 'the inner side' : this.down;
    if (sim.state !== 'play' || p.mode === 'dead' || p.mode === 'flight') hint = '';
    else if (sim.sated) hint = 'Sated — leap to leave';
    else if (p.mode === 'jump') hint = this.tut.jumped ? ''
      : `Aim with your nose: ${up} on the beat to leap · ${down} back`;
    else if (inFirst) {
      const n = sim.activeStorm.state.creatures.filter((c) => c.kind === 'fish' && c.state === 'rest').length;
      if (!t.moved) hint = sides ? '<b>Tap a side on the beat</b> to switch to the stream on that side' : `${this.up} / ${this.down} <b>on the beat</b> to switch streams`;
      else if (!t.ate) hint = 'Eat green <span class="g">slowfish</span>. Avoid red <span class="r">blowfish</span>.';
      else if (n > 0 && sim.beat - t.startBeat < 70) hint = sim.offbeatMode === 'flounder'
        ? 'Off-beat = flounder &amp; slowdown. Waiting is safe.'
        : 'Off-beat = a slow, heavy move and no combo. Waiting is safe.';
      else hint = sides ? 'From the <b>outer</b> stream, tap the outer side on the beat to leap' : `From the <b>outer</b> stream, ${this.up} on the beat to leap`;
    }
    if (hint !== this.lastHint) {
      this.lastHint = hint;
      if (hint) this.el.hint.innerHTML = hint;
      this.el.hint.classList.toggle('show', !!hint);
    }
  }
}
