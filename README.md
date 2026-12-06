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

Every stream (ring) carries you along its current. Changing streams is your only control,
and a change only works **on the beat**.

| Action | Keyboard | Touch / mouse |
| --- | --- | --- |
| Swim outward one stream | ↑ / W / → / D | tap the top half |
| Swim inward one stream | ↓ / S / ← / A | tap the bottom half |
| Toggle camera (orbit / fixed) | C | CAM button |
| Mute | M | SOUND button |
| Audio offset ±10 ms (if the beat feels late, e.g. Bluetooth) | [ / ] | — |

- An **on-beat** move glides you to the next stream. An **off-beat** move makes you flounder: you
  thrash, end up back where you started, and the tempo (and with it the whole world) drops by about 25%.
  Waiting is always safe.
- **Green** glow is food: sleeping blowfish, and rival sharks smaller than you. **Red** is lethal:
  armed blowfish, and rival sharks bigger than you. Sleeping blowfish wake and arm themselves if you
  wait too long. Their glow turns from green to amber to red as a warning.
- Fill the **satiety** meter to win. It drains slowly, and if it empties you starve.
- Dying sends you back to the first storm with the same map.
- **Leaping:** from the outermost stream, move outward on the beat to enter jump view. Time runs 3×
  faster and a trajectory line shows where you'd go. Move outward on the beat again to launch, or inward
  to cancel.
- The tempo creeps up the longer you play cleanly, and the music adds layers as it does.

## URL parameters

- `?seed=N` sets a deterministic world seed.
- `?autoplay=1` lets the built-in bot play with perfect timing. Combine it with `mute=1` to start
  without the title screen.
- `?mute=1` turns all audio off. The game then runs on a silent clock.
- `?cam=orbit|fixed` sets the camera mode. `orbit` turns the camera so outward is always up the screen.
  `fixed` keeps north up and the storm circles on screen. The choice is saved in localStorage.

`window.__game` exposes the live simulation (`__game.sim`), renderer, clock and music for debugging.

## Tests

```sh
node --test
```

The simulation in `src/sim/` is pure: no three.js, DOM or audio. It is stepped in beat-time with
`step(dtBeats)` and `input(dir, beatTime)`, so it runs in Node. The tests cover:

- rhythm judgement, floundering and tempo
- eating, waking blowfish and current reversals
- death and restart, and starvation
- jump view, cancelling and launching. Every launch must land in another storm.
- juvenile chases and predator evasion
- whole games: a perfect bot and a sloppy one must both win stage one

## Layout

```
index.html, style.css      page, HUD markup, import map
src/main.js                bootstrap: clock ↔ sim ↔ audio ↔ renderer ↔ HUD, input, autoplay
src/clock.js               lookahead beat clock (audio clock or performance.now)
src/audio.js               procedural music and sound effects (WebAudio)
src/hud.js                 DOM HUD, popups, tutorial hints, overlays
src/render/renderer.js     scene, camera, post-processing (bloom, grade, vignette)
src/render/clouds.js       gas-giant cloud shader (rendered at reduced resolution)
src/render/rings.js        stream / current visualisation shader
src/render/models.js       procedural shark and blowfish models
src/render/fx.js           particles, shockwaves, screen shake
src/sim/config.js          all gameplay tuning numbers
src/sim/world.js           seeded, endless storm placement
src/sim/sim.js             the simulation
src/sim/bot.js             autoplay bot (lookahead search)
test/                      node --test suites
test-support/arena.js      hand-built storm fixture used by the tests
```
