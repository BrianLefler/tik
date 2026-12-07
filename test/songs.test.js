import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SONGS, MODES, FORM, FORM_START, sectionAt, pickSong, inRange, chordMidis, degMidi, tempoSwitchDue, MIN_SONG_BARS } from '../src/songs.js';

test('at least six songs, each with its own name, key/mode and complete parts', () => {
  assert.ok(SONGS.length >= 6);
  assert.equal(new Set(SONGS.map((s) => s.name)).size, SONGS.length);
  assert.equal(new Set(SONGS.map((s) => `${s.tonic % 12}-${s.mode}`)).size, SONGS.length, 'key + mode differ per song');
  assert.ok(new Set(SONGS.map((s) => s.mode)).size >= 6, 'at least six different modes');
  const sixteen = (p, what) => assert.equal(p.length, 16, what);
  for (const s of SONGS) {
    assert.ok(MODES[s.mode], s.name);
    assert.ok(s.range[1] - s.range[0] >= 25, `${s.name}: a usable tempo range`);
    for (const k of ['snare', 'snareDrop', 'hats', 'hatsDrop', 'kickX']) sixteen(s.drums[k], `${s.name} ${k}`);
    sixteen(s.bass.pat, s.name); sixteen(s.bass.patB, s.name); sixteen(s.arp.pat, s.name);
    if (s.pad.stab) sixteen(s.pad.stab, s.name);
    for (const ph of [s.lead.mA, s.lead.mB]) {
      for (const [st, deg, len] of ph) {
        assert.ok(Number.isInteger(st) && st >= 0 && st < 32, `${s.name}: phrase step`);
        assert.ok(Number.isInteger(deg) && len > 0 && st + len <= 32, `${s.name}: phrase note`);
      }
    }
    assert.ok(s.trim > 0.3 && s.trim < 2);
  }
});

test('the song form has the five sections, 16+ bars each, and loops from the groove', () => {
  assert.deepEqual(FORM.map((f) => f.name), ['intro', 'groove', 'build', 'drop', 'breakdown']);
  for (const f of FORM) assert.ok(f.bars >= 16);
  assert.equal(sectionAt(0).name, 'intro');
  assert.equal(sectionAt(FORM_START.drop + 3).name, 'drop');
  assert.equal(sectionAt(FORM_START.drop + 3).barIn, 3);
  const after = sectionAt(FORM_START.end);
  assert.equal(after.name, 'groove');
  assert.equal(after.barIn, 0);
  assert.equal(after.pass, 1);
});

test('every tempo the game can reach has at least two songs, and choice follows tempo', () => {
  for (let bpm = 78; bpm <= 170; bpm++) {
    const n = SONGS.filter((s) => inRange(s, bpm)).length;
    assert.ok(n >= 2, `bpm ${bpm} has ${n} songs`);
    const cur = pickSong(bpm);
    assert.ok(inRange(SONGS[cur], bpm));
    const next = pickSong(bpm, cur, [cur]);
    assert.notEqual(next, cur, 'a new song when one is asked for');
    assert.ok(inRange(SONGS[next], bpm));
  }
  // out of every range: the nearest one
  assert.ok(inRange(SONGS[pickSong(200)], 178));
});

test('pickSong avoids recently played songs', () => {
  const bpm = 112;
  const cands = SONGS.map((s, i) => i).filter((i) => inRange(SONGS[i], bpm));
  assert.ok(cands.length >= 3);
  const first = pickSong(bpm, -1, []);
  const second = pickSong(bpm, first, [first]);
  const third = pickSong(bpm, second, [second, first]);
  assert.equal(new Set([first, second, third]).size, 3);
});

test('harmony helpers stay in key', () => {
  for (const s of SONGS) {
    const sc = MODES[s.mode];
    for (let d = -7; d < 14; d++) {
      const m = degMidi(s, d);
      assert.ok(sc.includes((((m - s.tonic) % 12) + 12) % 12));
    }
    for (const deg of s.prog) {
      const c = chordMidis(s, deg);
      assert.equal(c.length, 4);
      assert.ok(c[0] < c[1] && c[1] < c[2] && c[2] < c[3]);
    }
  }
});

test('tempo-driven song changes never flap, even with the fastest tempo rise', () => {
  for (const rise of [0.0019, 0.005, 0.01, 0.015]) {
    let bpm = 84, song = pickSong(bpm), bars = 0, recent = [song];
    const runs = [];
    for (let bar = 0; bar < 400; bar++) {
      bpm = Math.min(170, bpm * Math.pow(1 + rise, 4));
      bars++;
      if (tempoSwitchDue(SONGS[song], bpm, bars)) {
        runs.push(bars);
        song = pickSong(bpm, song, recent);
        recent = [song, ...recent].slice(0, 6);
        assert.ok(inRange(SONGS[song], bpm), `rise ${rise}: the new song suits ${bpm.toFixed(0)} bpm`);
        bars = 0;
      }
    }
    assert.ok(runs.every((b) => b >= MIN_SONG_BARS), `rise ${rise}: runs ${runs}`);
    assert.ok(runs.length <= 4, `rise ${rise}: ${runs.length} tempo changes on the way to the cap`);
    assert.ok(!tempoSwitchDue(SONGS[song], 170, 999), 'the song at the cap stays');
  }
  assert.ok(MIN_SONG_BARS >= 24 && MIN_SONG_BARS <= 32);
});

test('the finale: a major-key piece in the song\'s key that resolves to the tonic', async () => {
  const { finaleScore, MODES: M, SONGS: S } = await import('../src/songs.js');
  const major = new Set(M.ionian);
  for (const s of S) {
    for (const bpm of [s.range[0], s.range[1]]) {
      const f = finaleScore(s.tonic, bpm);
      assert.equal(f.key % 12, s.tonic % 12, 'keeps the song\'s tonic');
      assert.ok(f.end > 11 && f.end < 21, `${s.name} at ${bpm}: ${f.end.toFixed(1)} s`);
      // after the pickup every pitched note is in the major scale
      for (const n of f.notes) {
        if (n.at < f.notes.find((x) => x.part === 'crash').at - 1e-9) continue;
        for (const m of n.midis || (n.midi !== undefined ? [n.midi] : [])) assert.ok(major.has(((m - f.key) % 12 + 12) % 12), `${s.name}: ${m} out of key`);
      }
      // the last chord is the tonic major triad, and the last melody note is the tonic
      const last = f.notes.filter((n) => n.at >= f.cadence - 1e-9);
      const pad = last.find((n) => n.part === 'pad');
      assert.deepEqual([...new Set(pad.midis.map((m) => (m - f.key) % 12))].sort((a, b) => a - b), [0, 4, 7]);
      assert.equal((last.find((n) => n.part === 'lead').midi - f.key) % 12, 0);
      // nothing starts after the cadence except the final flourish
      assert.ok(f.notes.every((n) => n.at <= f.cadence + 1));
    }
  }
});
