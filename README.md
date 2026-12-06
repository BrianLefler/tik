# Tik

*Do you know the song?*

A rhythm game about a biomechanical skyshark hunting in the cloud storms of a gas giant.
Plain HTML + ES modules + three.js r170 (loaded from jsDelivr through an import map). No build step.

## Run

```sh
python3 -m http.server 8000
# open http://localhost:8000/
```

Any static file server works, including GitHub Pages (all paths are relative). It has to be
served over HTTP; opening `index.html` as a `file://` URL won't load the ES modules.

## Play

Every storm is a whirlpool of cloud lanes. Each lane (stream) is its own band of streaky cloud
flowing in its current's direction, and it carries you along with it. Direction is colour, everywhere:
**warm amber / ochre lanes flow clockwise, cool teal / steel-blue lanes flow counter-clockwise**.
Where opposite currents meet, their edges roll up into billows. Currents never reverse. Your lane glows
a little brighter. Changing lanes is your only
control, and a change only works **on the beat**.

| Action | Keyboard | Touch / mouse |
| --- | --- | --- |
| Swim outward one stream | ↑ / W (also → / D in orbit and fixed view) | tap the top half |
| Swim inward one stream | ↓ / S (also ← / A in orbit and fixed view) | tap the bottom half |
| Forward view: move to the lane on that side of the screen (the eye's side = inward) | ← / A, → / D | tap the left / right half |
| Cycle camera (forward / orbit / fixed) | C | CAM button |
| Settings (camera, game speed, launch-prep speed, audio offset) | Esc | ⚙ button |
| Mute | M | SOUND button |
| Next song | N | — |
| Audio offset ±10 ms (if the beat feels late, e.g. Bluetooth) | [ / ] | — |

- An **on-beat** move glides you to the next stream. An **off-beat** move makes you flounder: you
  thrash, end up back where you started, and the tempo (and with it the whole world) drops by about 25%.
  Waiting is always safe.
- **Green** glow is food: sleeping blowfish, and rival sharks smaller than you. **Red** is lethal:
  armed blowfish, and rival sharks bigger than you. Sleeping blowfish wake and arm themselves if you
  wait too long. Their glow turns from green to amber to red as a warning.
- The creatures wear painted hides (`assets/creatures/`, provenance in `prompts.json`), and the
  gameplay colour lives in them: food glows green along its seams, armed blowfish crack open into
  ember-red fissures that pulse on the beat, and your shark carries restrained cyan-white markings
  (a stripe down the back, fin edges, eyes). Sharks are drawn darker than the lanes, with broad
  wing-like pectorals, a tall dorsal, a big crescent tail and a contact shadow, so they read from above
  and behind. Rivals share your hide with green or red markings; size tells juvenile from predator.
- Fill the **satiety** meter to win. It drains slowly, and if it empties you starve.
- Dying sends you back to the first storm with the same map.
- **Leaping:** from the outermost stream, move outward on the beat to enter jump view: you circle the
  launch orbit while the camera climbs high above the clouds. There is no aiming line: your shark's nose
  (and its wake) is the aim. Move outward on the beat again to leap along a dead-straight tangent, or
  inward to cancel. Storms are forgiving to hit; only if your line misses everything within range does
  the jet stream bend you into the nearest storm. Flights take roughly 4 to 12 beats. The tempo never
  changes for jumps.
- **No UI in the playfield.** The beat lives in the world: on every kick the lanes swell and a ripple
  runs out from the eye, the shark's seams flash and its tail whips, creatures bob, and the camera
  breathes. A good move surges the shark forward with a burst of vapour (bigger for a perfect); a bad one
  sputters sparks and the whole world sags in speed and colour. Hints sit small at the bottom-left edge.
- Blowfish drift slowly, sleeping or armed. Sleeping ones you leave too long arm themselves, then
  sink out of the storm a little later (you lose the meal). Armed ones form gates and walls with gaps. Every storm has one
  lane that never arms, and arriving creatures are shoved away from your landing point.
- The tempo creeps up the longer you play cleanly.

## Music

Seven original songs, all synthesised live in WebAudio and sequenced on the game's own 16th-note grid,
so the music *is* the beat: the kick lands on every beat in every section.

| Song | Key / mode | Tempo band (BPM) | Character |
| --- | --- | --- | --- |
| Barometer Lullaby | G ionian | 72–100 | music-box bells, brushes, sine bass |
| Lantern Thermals | D dorian | 76–106 | swung, FM electric piano, rim and soft snare |
| Copper Anvil Cloud | A aeolian | 84–116 | straight and punchy, saw stabs, pulse lead, clap |
| Ammonia Rain | E phrygian | 100–136 | heavy half-time backbeat, FM bass, detuned saw lead |
| Glass Updraft | B♭ lydian | 110–144 | bright 16th arps, offbeat open hats, bell lead |
| Eyewall Engine | C harmonic minor | 124–172 | acid bass, driving 16th hats |
| Jovian Switchback | F mixolydian | 136–178 | half-time feel with double-time hats, pulse lead |

- Each song runs intro (16 bars) → groove (32) → build (16) → drop (32) → breakdown (16), then loops
  from the groove with variations (call-and-answer phrases, alternate bass bars, drum fills at every
  section end, octave doubling in later drops).
- Songs are chosen by tempo. When the tempo creeps (or a flounder drops it) out of the song's band, the
  next song comes in on a bar line after a fill and riser. Jump view thins the arrangement; the flight
  gets a riser and a high-pass sweep; **landing is the drop**: the current song jumps to its drop, or a
  new storm gets a new song after about 40 bars. Death and winning have their own stingers.
- Game sounds are part of the music: eating plays a note from the current chord on the next 16th
  (climbing with a run of meals), and explosions and landings are tuned to the song's key.
- Mixing: sidechain ducking from the kick, generated-impulse convolution reverb, tempo-synced delay,
  a master compressor and a soft limiter. Songs are loudness-matched (about −12.8 LUFS in full
  arrangement, within ±0.2 dB; peaks below −1.2 dBFS).
- The song name shows briefly at the top-right edge when it changes. N skips to the next song.

## URL parameters

- `?seed=N` sets a deterministic world seed.
- `?autoplay=1` lets the built-in bot play with perfect timing. Combine it with `mute=1` to start
  without the title screen.
- `?mute=1` turns all audio off. The game then runs on a silent clock.
- `?cam=forward|orbit|fixed` sets the camera mode. `forward` (the default) is a chase camera behind and
  above the shark, looking along its travel toward the horizon and leaning toward the storm's eye; in jump
  view it climbs to a high, map-like vantage, heading-up, so you can survey every storm ahead. `orbit`
  turns a top-down camera so outward is always up the screen. `fixed` keeps north up.
- `?speed=X` sets the game speed: a movement multiplier for everything (you, rivals, blowfish, flights),
  from 0.5 to 4 in steps of 0.25. Default 2. It never changes the tempo.
- `?prep=X` sets an extra movement multiplier that applies only in jump view, from 1 to 3. Default 1.
- `?track=N` pins song N (1–7, in the order of `src/songs.js`); automatic song changes stop. N still skips.

Settings changed in the panel take effect immediately and are saved in localStorage (`tik.*` keys).
URL parameters override the saved values.

`window.__game` exposes the live simulation (`__game.sim`), renderer, clock and music for debugging.

## Tests

```sh
node --test
```

The simulation in `src/sim/` is pure: no three.js, DOM or audio. It is stepped in beat-time with
`step(dtBeats)` and `input(dir, beatTime)`, so it runs in Node. The tests cover:

- rhythm judgement, floundering and tempo
- eating, waking blowfish (and woken blowfish sinking away), fixed current directions
- death and restart, and starvation
- jump view, cancelling and launching. Every launch must land in another storm (straight line, or the
  fallback bend), and the tempo stays put.
- the speed sliders: angular speed scales linearly, and there is no tunnelling at 4×
- blowfish speed, the never-armed safe lane and safe arrivals
- juvenile chases and predator evasion
- the soundtrack data (`test/songs.test.js`): every song is complete and in key, the form has its five
  sections, every reachable tempo has at least two songs, and song choice avoids repeats
- whole games: a perfect bot and a sloppy one must both win stage one at 2×, with smoke runs at 0.5× and 4×

## Layout

```
index.html, style.css      page, HUD markup, import map
src/main.js                bootstrap: clock ↔ sim ↔ audio ↔ renderer ↔ HUD, input, autoplay
src/clock.js               lookahead beat clock (audio clock or performance.now)
src/audio.js               synth voices, mixer and sequencer for the songs, game sounds (WebAudio)
src/songs.js               the songs as data, song form, harmony and tempo-based song choice
src/hud.js                 DOM HUD, popups, tutorial hints, overlays
src/render/renderer.js     scene, camera, post-processing (bloom, grade, vignette)
src/render/clouds.js       gas-giant cloud shader with the storm lanes, plus sky dome (reduced resolution)
src/render/models.js       shark and blowfish meshes and painted-hide materials
assets/creatures/          hide textures (loaded in the background; flat fallback colour until then)
src/render/fx.js           particles, shockwaves, screen shake
src/sim/config.js          all gameplay tuning numbers
src/sim/world.js           seeded, endless storm placement
src/sim/sim.js             the simulation
src/sim/bot.js             autoplay bot (lookahead search)
test/                      node --test suites
test-support/arena.js      hand-built storm fixture used by the tests
```
