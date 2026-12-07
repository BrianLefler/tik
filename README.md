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
**warm amber / ochre lanes flow clockwise, cool slate / teal-grey lanes flow counter-clockwise**.
Where opposite currents meet, their edges roll up into billows. Currents never reverse. Storms are
**ellipses**, each with its own shape and orientation (from nearly round to about 0.6 as wide as long;
the first storm is only mildly oval, and big storms are rounder because their eye must stay open).
The lanes are concentric elliptical bands, every one exactly a lane-width from the next all the way
round, and everything rides them at a constant speed, so the sharp ends are not faster. Storms are
features of the deck rather than discs on it: the bands part around each oval and are wound into it,
a turbulent wake trails downstream, and the lanes are the deck's own clouds pushed warm or cool. The
storm you are in is a little more articulated than distant ones.

About one storm in seven (never the first) is a **figure-8**: two lobes, each with its own eye and
its own inner lanes (the lobes can differ in size), wrapped by **one shared outer lane**, an hourglass
loop round both lobes, which sit almost touching, like two overlapping circles, so the waist between
them is short. Its flow turns the same way round each lobe, so at the waist the loop's two sides press
together running in opposite directions and roll up into a compact knot of curls. Riding the outer lane carries you from one lobe to the other. Along the short
waist stretch, an inward move hops across to the other side of the same outer lane, heading back
round the lobe you came from; anywhere else an inward move goes straight in to the nearer lobe's
outermost inner lane (never a long slide across). Moving
outward from a lobe's inner lanes returns to the shared lane, and outward from the shared lane is jump
view as usual (the launch orbit is a rounder loop round the same two lobes). Rival sharks use the lobes and the shared lane
but never hop the waist. Your lane glows
a little brighter. Changing lanes is your only
control, and a change is only clean **on the beat**.

| Action | Keyboard | Touch / mouse |
| --- | --- | --- |
| Swim outward one stream | ↑ / W (also → / D in orbit and fixed view) | orbit / fixed view: tap the top half |
| Swim inward one stream | ↓ / S (also ← / A in orbit and fixed view) | orbit / fixed view: tap the bottom half |
| Forward view (default): move to the lane on that side of the screen (the eye's side = inward) | ← / A, → / D | tap the left / right half |
| Cycle camera (forward / orbit / fixed) | C | CAM button |
| Settings (camera, off-beat moves, beat window, game speed, launch-prep speed, tempo rise, audio offset, timing) | Esc | ⚙ button |
| Mute | M | SOUND button |
| Next song | N | — |
| Audio offset ±10 ms (positive = judge later; if your presses land late, e.g. Bluetooth) | [ / ] | settings slider |

- A press counts as **on the beat** within the **beat window**: by default ±34% of a beat each side
  (at 84 BPM that is ±243 ms), never tighter than ±90 ms. The **Beat window** setting runs from ±10% to
  ±50% (50% = every press counts) and shows the window in ms at the current tempo. The inner 40% of the
  window is a **perfect** (a stronger surge).
- **Timing.** Every press is judged at the moment it happened (the input event's timestamp, mapped to
  the audio clock), against the beat as you *hear* it: the audio clock minus the output latency (a
  typical 30 ms on iPhone/iPad and 15 ms elsewhere when the browser does not report it), the compressor's
  6 ms look-ahead and your **Audio offset** (positive = judge later). The world's beat pulse is drawn one
  frame ahead so it peaks as the kick is heard. The end and death screens, and the **Timing** section of the
  settings (this run and all runs, with a reset), show every press across the beat with the window
  marked, early / late shares, near misses and the mean and median offset. With 12+ presses and a
  median more than 15 ms off, a one-tap button shifts the audio offset by that much.
- An **on-beat** move glides you quickly to the next stream and builds your combo. What an **off-beat**
  move does is a setting (**Off-beat moves**):
  - **Slow** (default): the move still happens, but slowly. The shark labours across for two whole beats
    (no surge, a muffled dip in the music), you can't move again until it lands, collisions still count,
    your combo resets, and the tempo skips its creep meanwhile (it never drops). From the outer
    stream you drift slowly into jump view; an off-beat leap winds up for two beats before it goes (no input meanwhile) (so
    the aim has moved on), and an off-beat cancel is a slow glide back.
  - **Flounder**: the classic punishment. You thrash for two beats, end up back where you started,
    and the tempo (and with it the whole world) drops by about 25%, with a tape-sag in the music.
  Waiting is always safe.
- The little fish are **lowfish**, in two states. A **slowfish** (resting) is slim, deflated, sleepy
  and green: a green-tinted hide with rows of glowing green spots. It is food. A **blowfish** (armed)
  is the same fish inflated to about six times the volume: fat, spiky, its hide cracked into ember-red
  fissures. It is lethal. Slowfish wake and become blowfish if you wait too long (34 to 68 seconds
  of play after you first enter a storm, less in harder storms; timed in seconds, so the climbing tempo
  does not hurry them): over the last six
  beats they swell in gulps on the beat while the green drains to amber, then red, and then they burst
  into a blowfish. The collision size follows what you see (small slowfish, big blowfish).
- **Green** is food: slowfish, and rival sharks smaller than you. **Red** is lethal: blowfish, and
  rival sharks bigger than you.
- The creatures wear painted hides (`assets/creatures/`, provenance in `prompts.json`), and the
  gameplay colour lives in them: slowfish carry glowing green spots, blowfish crack open into
  ember-red fissures that pulse on the beat, and your shark carries restrained cyan-white markings
  (a stripe down the back, fin edges, eyes). Sharks are drawn darker than the lanes, with broad
  wing-like pectorals, a tall dorsal, a big crescent tail and a contact shadow, so they read from above
  and behind. Every shark, fins included, fits inside its own lane: yours fills about 85% of it and
  the biggest predator about 96%, whatever the storm size or camera. Rival sharks show their size in their
  **length** (their span stays lane-sized): a **predator** is about twice your length, with a heavy head,
  three dorsal fins, a char-black hide cracked with red-hot seams, a red under-glow and an ember wake.
  A **juvenile** is about half your length, stubby and big-eyed, pale with bright green markings, a green
  glow and a green wake. Their hit shape is a capsule along the body, so a predator's tail is as
  dangerous as its jaws, while a juvenile is a small mouthful. Neither reaches into the next lane.
- Fill the **satiety** meter. It drains slowly, and if it empties you starve.
- **Sated.** When the meter fills it stays full and glows: no more drain and no more starving. The
  dangers are still real, though: a blowfish or a predator still kills you and restarts the map, so
  leave promptly. Play goes on; the edge hint says *Sated — leap to leave*. The next launch (outward into jump view, outward
  again) is the finale: the shark leaps up and out of the atmosphere, the camera follows and pulls
  back, the horizon bends, and the banded planet falls away below, a ball against the stars with a
  thin rim of atmosphere and its storms shrunk to ovals. A triumphant piece plays over it. Inputs are
  ignored during the climb (after about 4 seconds a tap or key skips ahead), then the end screen fades
  in with the run's stats, your timing and *Dive again*.
- Dying sends you back to the first storm with the same map.
- **Leaping:** from the outermost stream, move outward on the beat to enter jump view: you circle the
  launch orbit while the camera climbs high above the clouds. There is no aiming line: your shark's nose
  (and its wake) is the aim. Move outward on the beat again to leap along a dead-straight tangent, or
  inward to cancel. A leap flies a **true straight line**: a storm
  catches you only if the line actually crosses its outer lane (with a quarter-unit tolerance), so you
  can thread the gap between near storms to reach a far one, up to 200 units away. Long flights speed up
  after about 8 beats. Only if the line crosses no storm at all does the flight bend, late and gently,
  into the storm nearest the line ahead of you. The tempo never changes for jumps.
- **Safe arrival.** Nothing is moved out of your way. When you launch, and again for the final approach
  (about one beat of flight before impact), the game predicts where every blowfish and predator in the
  target storm will be over the first eight beats after you land, including predators cutting outwards
  to chase you. It picks the outer-lane spot nearest your true impact point, at most 3 units (or about
  17 degrees of the lane) away, where with no input nothing lethal comes within a comfortable margin
  of you and the lane inside is clear near you too; if none in reach is fully safe it takes the safest.
  The shark then banks gently into that spot and merges with the lane's flow (an arrival against the
  flow lands at an angle and lets the current straighten it, never hooking round).
- **No UI in the playfield.** The beat lives in the world: on every kick the lanes swell and a ripple
  runs out from the eye, the shark's seams flash and its tail whips, creatures bob, and the camera
  breathes. A good move surges the shark forward with a burst of vapour (bigger for a perfect); a bad one
  sputters sparks and the whole world sags in speed and colour. Hints sit small at the bottom-left edge.
- Lowfish drift slowly. Slowfish you leave too long wake into blowfish, which sink out of the storm a
  little later (you lose the meal). Blowfish form gates and walls with gaps in the inner lanes. The
  **outer lane is every storm's refuge**: it never holds a blowfish and its slowfish never wake, so you
  always land among food (rival sharks still roam there). A new run starts in the first storm's outer lane.
- The tempo rises the longer you play cleanly: by default +0.5% per beat (from 84 BPM it passes 100
  in about 35 beats and reaches the 170 BPM cap in about 140). **Tempo rise** in the settings sets it
  from 0 (steady) to 1.5% per beat. Dying starts the tempo over.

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
- Songs are chosen by tempo. When the tempo rises (or a flounder drops it) out of the song's band, the
  next song comes in on a bar line after a fill and riser, but never before the song has had 28 bars:
  with a fast rise a song follows the tempo past its band rather than flapping between songs. Jump view thins the arrangement; the flight
  gets a riser and a high-pass sweep; **landing is the drop**: the current song jumps to its drop, or a
  new storm gets a new song after about 40 bars. Death and filling the meter have their own stingers.
- **Escape Velocity**, the finale: on the leap out, the song stops on the next beat and a short
  major-key piece takes over from its key and tempo. One pickup bar at the current tempo climbs
  ♭VI–♭VII into the song's tonic made major while a riser opens the filters and the tempo eases to
  112–132 BPM; then a fanfare over I–IV–vi–V–IV–V with driving bass, four-on-the-floor kick, bell
  arpeggios and tom fills, ending on a held tonic chord that rings out (about 16–19 s in all). Offline
  renders peak at −1.4 to −2.3 dBFS with no clipped samples, sit within ±0.6 LU of the songs, decay to
  silence and leave no audio nodes behind.
- Game sounds belong to the creatures, not an arcade: eating is a synthesised wet chomp on the next
  16th (a jaw snap, a crunch, a slurp through gliding formant filters and a soft gulp, varied a little
  every bite; a juvenile shark is a bigger, two-bite meal), with a faint swell of the current chord
  under it. Filling the bar is a warm swell of the song's major chord with a deep exhale; a bump into
  the eye wall is a dull knock; explosions and landings are tuned to the song's key.
- Mixing: sidechain ducking from the kick, generated-impulse convolution reverb, tempo-synced delay,
  a master compressor and a soft limiter. Songs are loudness-matched (about −12.8 LUFS in full
  arrangement, within ±0.2 dB; peaks below −1.2 dBFS).
- The song name shows briefly at the top-right edge when it changes. N skips to the next song.

## Phones and tablets

The game is built to be played by touch. In the default forward view, tap the left or right half of
the screen to move to the lane on that side; in orbit and fixed view, tap the top half to go outward
and the bottom half to go inward. Buttons and sliders are finger-sized, and the page blocks pinch-zoom,
double-tap zoom, scrolling, text selection and long-press menus. Audio starts on the first tap (on
iPhone it plays through the silent switch where Safari allows it; if not, check the switch). Rotating
the phone re-fits the view, and the layout respects the notch and home-indicator safe areas. Rendering
resolution adapts: if frames keep taking longer than about 20 ms, the pixel ratio and the cloud render
scale step down (phones start one step down), and step back up when there is headroom.

## URL parameters

- `?seed=N` sets a deterministic world seed.
- `?autoplay=1` lets the built-in bot play with perfect timing. Combine it with `mute=1` to start
  without the title screen.
- `?mute=1` turns all audio off. The game then runs on a silent clock.
- `?cam=forward|orbit|fixed` sets the camera mode. `forward` (the default) is a chase camera behind and
  above the shark, looking along its travel toward the horizon and leaning toward the storm's eye; in jump
  view it climbs to a high, map-like vantage, heading-up, so you can survey every storm ahead. `orbit`
  turns a top-down camera so outward is always up the screen. `fixed` keeps north up.
- `?speed=X` sets the game speed: a movement multiplier for everything (you, rivals, lowfish, flights),
  from 0.5 to 4 in steps of 0.25. Default 2. It never changes the tempo.
- `?prep=X` sets an extra movement multiplier that applies only in jump view, from 1 to 3. Default 1.
- `?offbeat=slow|flounder` sets what an off-beat move does (see above). Default `slow`.
- `?rise=X` sets the tempo rise in % per beat, 0 to 1.5. Default 0.5.
- `?window=X` sets the beat window in % of a beat each side, 10 to 50. Default 34.
- `?fig8=1` (debug) makes the four storms next to the start figure-8s, so one is a single leap away.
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

- rhythm judgement and tempo; both off-beat modes: slow moves (two-beat glide, input lock, combo reset,
  no tempo creep, slow drift into jump view, two-beat launch wind-up, slow cancel) and floundering
- eating, slowfish waking into blowfish (and blowfish sinking away), fixed current directions
- death and restart, and starvation
- sated: the bar stays full with no drain, hazards still kill (and restart the map), play continues, and the next launch
  starts the ascent (no ordinary flight; stats in the event; inputs ignored from then on); a full bar
  alone never ends the run
- jump view, cancelling and launching. Every launch must land in another storm (straight line, or the
  fallback bend), and the tempo stays put.
- the speed sliders: speed scales linearly, and there is no tunnelling at 4×
- elliptical storms: a spread of shapes, lanes exactly one lane-width apart along the shared normal,
  constant linear speed round the ellipse, lane changes along the normal, a blowfish in the next lane
  never touching you anywhere round the ellipse, launches along the ellipse tangent landing in the
  elliptical outer lane, no overlapping storms, and the ellipse arc-length/perimeter/line-entry maths
- figure-8 storms: rarity and placement (never first, fitting their cells, no overlaps), a closed and
  smooth hourglass loop that `locate` inverts, lobes clear of each other, constant speed round the
  loop carrying you past both lobes, where the waist hop is allowed (only the short waist stretch,
  straight across, staying in the shared lane, then heading back round the same lobe), inward moves
  into the lobe on that side elsewhere, outward moves back onto the shared lane, innermost-lane bumps,
  jump view on the hourglass orbit with a tangent launch, landing on the shared lane, and bot wins on
  seeds full of figure-8s
- straight flights: a test builds two near storms either side of a launch line and a far storm on it;
  the shark threads the gap without bending and lands in the far storm
- lowfish speed, collision radii that follow the drawn size, the outer-lane refuge
- safe arrival: across 40 seeds and many launch angles, (almost) no death in the first 6 beats after
  landing with no input; no creature is moved by an arrival; the arrival moves at most 3 units from the
  true impact; the approach ends in the outer lane along its flow (or at most 110 degrees off it)
- juvenile chases and predator evasion
- input timing (`test/timing.test.js`): event timestamps map onto the audio clock (not handler time),
  latency and offset compensation, the Safari latency fallback, and the timing statistics and suggestion
- the soundtrack data (`test/songs.test.js`): every song is complete and in key, the form has its five
  sections, every reachable tempo has at least two songs, and song choice avoids repeats; the finale
  keeps each song's tonic, is entirely in the major key after the pickup, lasts 11–21 s and resolves to
  the tonic chord and note
- whole games: a perfect bot and a sloppy one must both fill the bar and leave (the ascent) at 2×, with
  smoke runs at 0.5× and 4×. Sated, the bot heads straight (and safely) for the outer lane and leaps.

## Layout

```
index.html, style.css      page, HUD markup, import map
src/main.js                bootstrap: clock ↔ sim ↔ audio ↔ renderer ↔ HUD, input, autoplay
src/clock.js               lookahead beat clock (audio clock or performance.now)
src/audio.js               synth voices, mixer and sequencer for the songs and the finale, game sounds (WebAudio)
src/songs.js               the songs and the finale as data, song form, harmony and tempo-based song choice
src/hud.js                 DOM HUD, popups, tutorial hints, overlays
src/render/renderer.js     scene, cameras (and the ascent), post-processing (bloom, grade, vignette)
src/render/clouds.js       gas-giant cloud shader with the storm lanes, plus sky dome (reduced resolution);
                           the finale bends the deck onto a sphere and turns the sky to stars
src/render/models.js       shark and lowfish meshes and painted-hide materials
assets/creatures/          hide textures (loaded in the background; flat fallback colour until then)
src/render/fx.js           particles, shockwaves, screen shake
src/sim/config.js          all gameplay tuning numbers
src/sim/world.js           seeded, endless storm placement and shapes
src/sim/geom.js            storm lane geometry (ellipses, figure-8 lobes and the hourglass loop):
                           positions, tangents, arc length, perimeter, point location, line entry
src/sim/sim.js             the simulation
src/sim/bot.js             autoplay bot (lookahead search)
test/                      node --test suites
test-support/arena.js      hand-built storm fixture used by the tests
```
