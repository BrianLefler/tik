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
          const t = { blowfish: ['BLOWN UP', 'A blowfish. Red means death.'], predator: ['DEVOURED', 'A bigger shark. Red means death.'], starved: ['STARVED', 'Keep eating — the meter drains slowly.'] }[e.cause] || ['LOST', ''];
          this.el.deadTitle.textContent = t[0];
          this.el.deadSub.textContent = t[1] + ' Back to the first storm…';
          this.el.dead.classList.remove('hidden');
          break;
        }
        case 'restart':
          this.el.dead.classList.add('hidden');
          break;
        case 'win': this.showWin(e); break;
      }
    }
  }

  showWin(s) {
    const mm = Math.floor(s.seconds / 60), ss = Math.floor(s.seconds % 60).toString().padStart(2, '0');
    const rows = [
      ['TIME', `${mm}:${ss}`], ['BEATS', s.beats], ['BEST COMBO', s.bestCombo], ['STORMS VISITED', s.storms],
      ['MEALS', s.eaten], ['DEATHS', s.deaths],
    ];
    this.el.winStats.innerHTML = rows.map(([k, v]) => `<div>${k}</div><div>${v}</div>`).join('');
    this.el.win.classList.remove('hidden');
    this.el.hint.classList.remove('show');
  }
  hideWin() { this.el.win.classList.add('hidden'); }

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
      this.el.meter.classList.toggle('low', sim.hunger < 0.12);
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
    if (sim.state === 'won' || p.mode === 'dead' || p.mode === 'flight') hint = '';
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
