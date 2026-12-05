// All gameplay tuning lives here. Distances are in "stream units" (1 = spacing
// between adjacent streams); speeds are distance per BEAT.
export const CFG = {
  // tempo
  baseBpm: 84,
  maxBpm: 170,
  creepPerBeat: 0.0019,      // +0.19% per beat
  flounderDrop: 0.25,        // tempo falls by 25% on an off-beat move
  jumpMul: 3,                // jump view / flight run the world at 3x

  // rhythm judgement
  windowBeats: 0.22,         // +/- fraction of a beat
  windowMinSec: 0.09,        // never tighter than +/- 90 ms
  perfectFrac: 0.4,          // inner 40% of the window = PERFECT

  // movement
  ringR0: 2.0,
  ringSpacing: 1.0,
  glideBeats: 0.5,
  flounderBeats: 1.5,
  playerSpeed: 1.0,
  playerRadius: 0.38,

  // blowfish
  fishRestSpeed: 0.15,
  fishArmedSpeed: 0.35,
  fishRestRadius: 0.3,
  fishArmedRadius: 0.42,
  wakeWarnBeats: 6,

  // rival sharks
  juvSpeed: 1.15,
  predSpeed: 0.75,
  sharkRadius: 0.38,         // scaled by size

  // hunger
  hungerStart: 0.2,
  hungerDrainPerBeat: 0.0006,
  fishFood: 0.028,
  juvFood: 0.09,

  // streams
  reverseWarnBeats: 4,

  // jump / launch
  orbitGap: 1.25,
  orbitSpeed: 1.6,
  launchSpeed: 3.2,
  launchRange: 95,
  homingTurn: 0.25,          // rad per beat (grows while homing)

  // death
  deathBeats: 3,

  // world
  cell: 36,
  stormChance: 0.85,
};
