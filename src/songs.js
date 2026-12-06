// The soundtrack: original songs as data, plus the pure helpers that read them
// (song form, harmony, tempo-based song choice). No WebAudio here, so this is
// unit-tested under node.
//
// Notation (all patterns are one 4/4 bar of 16 sixteenths):
//   drums   snare 'S' hit, 's' ghost; hats 'x' closed, 'g' soft closed, 'o' open; kickX 'X' extra kick
//   bass    'R' root (accent), 'r' root, 'O' octave, '5' fifth, '3' third, '7' seventh,
//           'b' the scale step above the root, 'a' approach note into the next chord, '-' hold
//   arp     chord-tone index '0'..'7' (4 tones per octave, rising), '-' hold, '.' rest
//   stab    'x' a short chord stab
//   lead    "step:degree:length ..." over a 2-bar phrase (32 sixteenths); degree is a
//           scale degree from the tonic (7 = octave, negative = below)
// The kick always lands on every beat, in every section: the game is played on it.

export const MODES = {
  ionian: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  aeolian: [0, 2, 3, 5, 7, 8, 10],
  harmonic: [0, 2, 3, 5, 7, 8, 11], // harmonic minor
};

// song form: intro -> groove -> build -> drop -> breakdown, then back to the groove
export const FORM = [
  { name: 'intro', bars: 16 },
  { name: 'groove', bars: 32 },
  { name: 'build', bars: 16 },
  { name: 'drop', bars: 32 },
  { name: 'breakdown', bars: 16 },
];
export const FORM_START = {};
{
  let b = 0;
  for (const s of FORM) { FORM_START[s.name] = b; b += s.bars; }
  FORM_START.end = b;
}
const LOOP_FROM = FORM_START.groove;

/** where song bar `bar` falls in the form (loops groove..breakdown forever) */
export function sectionAt(bar) {
  let pass = 0;
  if (bar >= FORM_START.end) {
    const loop = FORM_START.end - LOOP_FROM;
    pass = 1 + Math.floor((bar - FORM_START.end) / loop);
    bar = LOOP_FROM + ((bar - FORM_START.end) % loop);
  }
  for (let i = FORM.length - 1; i >= 0; i--) {
    const s = FORM[i];
    const b0 = FORM_START[s.name];
    if (bar >= b0) return { name: s.name, idx: i, barIn: bar - b0, bars: s.bars, pass };
  }
  return { name: 'intro', idx: 0, barIn: 0, bars: FORM[0].bars, pass: 0 };
}

/** MIDI note of scale degree `deg` (0 = tonic; may be negative or > 6) */
export function degMidi(song, deg, octave = 0) {
  const sc = MODES[song.mode];
  const o = Math.floor(deg / 7);
  return song.tonic + 12 * (o + octave) + sc[((deg % 7) + 7) % 7];
}
/** the chord's scale degree at song bar `bar` */
export function chordAt(song, bar) {
  const n = song.prog.length;
  return song.prog[Math.floor(Math.max(0, bar) / song.barsPerChord) % n];
}
/** diatonic seventh chord on scale degree `deg`: [root, third, fifth, seventh] as MIDI */
export function chordMidis(song, deg, octave = 0) {
  return [0, 2, 4, 6].map((k) => degMidi(song, deg + k, octave));
}

/**
 * Hysteresis for tempo-driven song changes: a song plays at least this many bars
 * before the tempo may move it on (landing in a new storm can still switch earlier),
 * so even a fast tempo rise never flaps between songs. Until then the song simply
 * follows the tempo past its band.
 */
export const MIN_SONG_BARS = 28;
export function tempoSwitchDue(song, bpm, barsPlayed) {
  return barsPlayed >= MIN_SONG_BARS && !inRange(song, bpm, 4);
}
export function inRange(song, bpm, slack = 0) {
  return bpm >= song.range[0] - slack && bpm <= song.range[1] + slack;
}
/**
 * Choose the song for a tempo: one whose range holds `bpm`, preferring a change
 * from `current`, songs not played recently, and songs with headroom above the
 * tempo (the tempo creeps upward, so they last longer).
 * @param recent song indices, most recent first
 */
export function pickSong(bpm, current = -1, recent = [], songs = SONGS) {
  let cands = songs.map((s, i) => i).filter((i) => inRange(songs[i], bpm));
  if (!cands.length) {
    // outside every range: nearest range
    const dist = (s) => Math.max(s.range[0] - bpm, bpm - s.range[1], 0);
    const best = Math.min(...songs.map(dist));
    cands = songs.map((s, i) => i).filter((i) => dist(songs[i]) === best);
  }
  if (cands.length > 1) cands = cands.filter((i) => i !== current);
  let pick = cands[0], bestScore = -Infinity;
  for (const i of cands) {
    const s = songs[i];
    const r = recent.indexOf(i);
    const fresh = r < 0 ? 1 : Math.min(1, r / 4);
    const head = Math.max(0, Math.min(1, (s.range[1] - bpm) / (s.range[1] - s.range[0])));
    const score = 2 * fresh + head;
    if (score > bestScore) { bestScore = score; pick = i; }
  }
  return pick;
}

/** "0:4:6 6:5:2" -> [[0,4,6],[6,5,2]] */
export function parseMel(str) {
  return str.trim().split(/\s+/).map((tok) => tok.split(':').map(Number));
}

// ---------------------------------------------------------------- the songs
export const SONGS = [
  {
    name: 'Lantern Thermals',
    tonic: 50, mode: 'dorian', range: [76, 106],
    prog: [0, 3, 2, 6], barsPerChord: 2,             // Dm7 G7 Fmaj7 Cmaj7, laid back
    swing: 0.58,
    kit: { kick: { f0: 140, f1: 46, decay: 0.42, click: 0.18, drive: 0.15, sub: 0.25 }, snare: ['rim', 'snare'], snareVel: 0.8, hat: { hp: 7800, vel: 0.8 } },
    drums: {
      snare: '....S.......S..s', snareDrop: '....S..s....S.ss',
      hats: 'x.g.x.g.x.g.x.go', hatsDrop: 'xgxgxgxoxgxgxgxo',
      kickX: '..........X.....',
    },
    bass: { voice: 'sub', oct: -1, pat: 'R-----r.5-..r-.a', patB: 'R-----r.5-.O-.3.', vel: 1 },
    pad: { voice: 'warm', bright: 0.8 },
    arp: { voice: 'bell', pat: '0.2.1.3.2.4.3.1.', oct: 1, vel: 0.8 },
    lead: { voice: 'fm', oct: 1, A: '0:4:6 6:5:2 8:4:4 12:2:4 16:3:6 22:2:2 24:0:8', B: '0:7:4 4:6:2 6:5:2 8:4:6 14:5:2 16:4:4 20:2:4 24:1:4 28:2:4' },
    fx: { rev: 0.5, delay: 0.75, fb: 0.38 },
    trim: 1.08,
  },
  {
    name: 'Copper Anvil Cloud',
    tonic: 57, mode: 'aeolian', range: [84, 116],
    prog: [0, 3, 5, 6], barsPerChord: 2,             // Am7 Dm7 Fmaj7 G7, straight and punchy
    swing: 0.5,
    kit: { kick: { f0: 175, f1: 50, decay: 0.34, click: 0.3, drive: 0.45, sub: 0.15 }, snare: ['clap', 'snare'], snareVel: 0.9, hat: { hp: 8600, vel: 0.9 } },
    drums: {
      snare: '....S.......S...', snareDrop: '....S.......S..s',
      hats: 'x.x.x.x.x.x.x.xo', hatsDrop: 'xgxgxgxgxgxgxgxo',
      kickX: '...........X....',
    },
    bass: { voice: 'saw', oct: -2, pat: 'R.r.O.r..rO.5.r.', patB: 'R.r.O.r..rO.5-a-', vel: 1 },
    pad: { voice: 'stab', bright: 1, stab: '..x...x...x..x..' },
    arp: { voice: 'pulse', pat: '0.1.2.0.1.2.0.3.', oct: 1, vel: 0.6 },
    lead: { voice: 'pulse', oct: 1, A: '0:7:2 2:7:2 4:6:2 6:4:4 10:3:2 12:4:4 16:2:3 19:3:3 22:4:4 26:2:2 28:0:4', B: '0:4:3 3:5:3 6:6:2 8:7:6 14:6:2 16:5:4 20:4:4 24:3:2 26:4:6' },
    fx: { rev: 0.32, delay: 0.5, fb: 0.3 },
    trim: 0.915,
  },
  {
    name: 'Ammonia Rain',
    tonic: 52, mode: 'phrygian', range: [100, 136],
    prog: [0, 1, 0, 6], barsPerChord: 2,             // Em F Em Dm: heavy, half-time backbeat
    swing: 0.5,
    kit: { kick: { f0: 120, f1: 40, decay: 0.55, click: 0.22, drive: 0.7, sub: 0.4 }, snare: ['snare', 'clap'], snareVel: 1, hat: { hp: 8400, vel: 1 } },
    drums: {
      snare: '........S.......', snareDrop: '......s.S......s',
      hats: 'x.xxx.x.x.xxx.xo', hatsDrop: 'xxgxxxgxxxgxxxgo',
      kickX: '.......X......X.',
    },
    bass: { voice: 'fm', oct: -2, pat: 'R--R...r.R--b-..', patB: 'R--R...r.R--b-a.', vel: 1 },
    pad: { voice: 'warm', bright: 0.45 },
    arp: { voice: 'pluck', pat: '0...2...1...3.2.', oct: 0, vel: 0.7 },
    lead: { voice: 'saw', oct: 1, A: '0:4:8 8:5:4 12:4:4 16:3:12 28:1:4', B: '0:7:6 6:8:2 8:7:8 16:5:8 24:4:8' },
    fx: { rev: 0.45, delay: 0.75, fb: 0.42 },
    trim: 0.64,
  },
  {
    name: 'Glass Updraft',
    tonic: 58, mode: 'lydian', range: [110, 144],
    prog: [0, 1, 5, 4], barsPerChord: 2,             // Bbmaj7 C7 Gm7 Fmaj7: bright, airy
    swing: 0.54,
    kit: { kick: { f0: 160, f1: 52, decay: 0.32, click: 0.25, drive: 0.2, sub: 0.1 }, snare: ['clap'], snareVel: 0.85, hat: { hp: 9800, vel: 0.85 } },
    drums: {
      snare: '....S.......S...', snareDrop: '....S.......S.s.',
      hats: 'g.o.g.o.g.o.g.o.', hatsDrop: 'gxogxgoggxogxgox',
      kickX: '................',
    },
    bass: { voice: 'pluck', oct: -2, pat: 'R..R..R.r..r..O.', patB: 'R..R..R.r..5..a.', vel: 1 },
    pad: { voice: 'glass', bright: 1 },
    arp: { voice: 'pluck', pat: '0123423104321234', oct: 1, vel: 0.5 },
    lead: { voice: 'bell', oct: 1, A: '0:4:2 2:6:2 4:8:4 8:7:2 10:8:2 12:9:4 16:8:6 22:6:2 24:4:8', B: '0:3:4 4:4:2 6:6:2 8:7:8 16:9:2 18:8:2 20:7:4 24:6:4 28:4:4' },
    fx: { rev: 0.55, delay: 0.75, fb: 0.4 },
    trim: 1.1,
  },
  {
    name: 'Eyewall Engine',
    tonic: 48, mode: 'harmonic', range: [124, 172],
    prog: [0, 5, 3, 4], barsPerChord: 2,             // Cm Abmaj7 Fm G7: driving acid
    swing: 0.5,
    kit: { kick: { f0: 190, f1: 48, decay: 0.3, click: 0.35, drive: 0.6, sub: 0.15 }, snare: ['snare', 'clap'], snareVel: 1, hat: { hp: 8200, vel: 0.85 } },
    drums: {
      snare: '....S.......S...', snareDrop: '....S..s....S.s.',
      hats: 'xgxgxgxgxgxgxgog', hatsDrop: 'xgxxxgxoxgxxxgxo',
      kickX: '..............X.',
    },
    bass: { voice: 'acid', oct: -1, pat: 'RrOrRr5rRrOr7rRa', patB: 'RrOrRr5rRO7O5O3a', vel: 1 },
    pad: { voice: 'warm', bright: 0.6 },
    arp: { voice: 'pulse', pat: '0.4.2.4.1.4.3.4.', oct: 1, vel: 0.45 },
    lead: { voice: 'saw', oct: 1, A: '0:7:3 3:6:3 6:7:2 8:4:4 12:5:4 16:7:3 19:8:3 22:9:2 24:8:8', B: '0:11:4 4:10:2 6:9:2 8:8:4 12:7:4 16:6:6 22:7:2 24:4:8' },
    fx: { rev: 0.3, delay: 0.75, fb: 0.32 },
    trim: 0.88,
  },
  {
    name: 'Jovian Switchback',
    tonic: 53, mode: 'mixolydian', range: [136, 178],
    prog: [0, 6, 3, 0], barsPerChord: 2,             // F7 Ebmaj7 Bbmaj7 F7: half-time feel, double-time hats
    swing: 0.5,
    kit: { kick: { f0: 150, f1: 44, decay: 0.36, click: 0.3, drive: 0.5, sub: 0.3 }, snare: ['snare', 'clap'], snareVel: 1, hat: { hp: 8800, vel: 0.8 } },
    drums: {
      snare: '........S.......', snareDrop: '..s.....S....s..',
      hats: 'x.gxx.gxx.gxx.go', hatsDrop: 'xxgxxxgxxxgxxxgo',
      kickX: '......X.........',
    },
    bass: { voice: 'fm', oct: -2, pat: 'R-----r.R--.5-O.', patB: 'R-----r.R--.7-a.', vel: 1 },
    pad: { voice: 'warm', bright: 0.7 },
    arp: { voice: 'pulse', pat: '0.2.4.2.1.3.5.3.', oct: 1, vel: 0.45 },
    lead: { voice: 'pulse', oct: 1, A: '0:7:6 6:9:2 8:7:4 12:6:4 16:4:12 28:6:4', B: '0:9:4 4:10:4 8:9:4 12:7:4 16:8:8 24:7:8' },
    fx: { rev: 0.4, delay: 0.75, fb: 0.35 },
    trim: 0.86,
  },
  {
    name: 'Barometer Lullaby',
    tonic: 55, mode: 'ionian', range: [72, 100],
    prog: [0, 2, 3, 1], barsPerChord: 2,             // Gmaj7 Bm7 Cmaj7 Am7: gentle music box
    swing: 0.56,
    kit: { kick: { f0: 130, f1: 48, decay: 0.4, click: 0.12, drive: 0.05, sub: 0.2 }, snare: ['brush', 'rim'], snareVel: 0.9, hat: { hp: 9000, vel: 0.8 } },
    drums: {
      snare: '....S.......S...', snareDrop: '....S.....s.S...',
      hats: '..x...x...x...x.', hatsDrop: 'g.x.g.x.g.x.g.xo',
      kickX: '................',
    },
    bass: { voice: 'sub', oct: -2, pat: 'R-----5-O-----r.', patB: 'R-----5-O---3-a.', vel: 1 },
    pad: { voice: 'glass', bright: 0.7 },
    arp: { voice: 'bell', pat: '0.1.2.3.4.3.2.1.', oct: 1, vel: 0.6 },
    lead: { voice: 'bell', oct: 1, A: '0:2:4 4:4:4 8:7:6 14:6:2 16:4:8 24:2:4 28:1:4', B: '0:5:4 4:4:2 6:2:2 8:4:8 16:3:4 20:2:4 24:0:8' },
    fx: { rev: 0.6, delay: 0.75, fb: 0.4 },
    trim: 0.99,
  },
];
for (const s of SONGS) { s.lead.mA = parseMel(s.lead.A); s.lead.mB = parseMel(s.lead.B); }
