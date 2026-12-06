// All gameplay tuning lives here. Distances are in "stream units" (1 = spacing
// between adjacent streams); speeds are distance per BEAT.
export const CFG = {
  // tempo
  baseBpm: 84,
  maxBpm: 170,
  creepPerBeat: 0.0019,      // +0.19% per beat
  flounderDrop: 0.25,        // tempo falls by 25% on an off-beat move

  // rhythm judgement
  windowBeats: 0.22,         // +/- fraction of a beat
  windowMinSec: 0.09,        // never tighter than +/- 90 ms
  perfectFrac: 0.4,          // inner 40% of the window = PERFECT

  // movement
  ringR0: 3.0,
  ringSpacing: 1.25,
  glideBeats: 0.5,
  flounderBeats: 1.5,
  // Speeds below are relative (player = 1). The Sim multiplies all movement by
  // sim.speedScale (default 2) and, in jump view, by sim.prepScale.
  playerSpeed: 1.0,
  playerRadius: 0.4,
  defaultSpeedScale: 2,
  defaultPrepScale: 1,

  // blowfish
  fishSpeed: 0.09,           // resting and armed alike: a slow drifting maze
  fishRestRadius: 0.32,
  fishArmedRadius: 0.45,
  wakeWarnBeats: 6,

  // rival sharks
  juvSpeed: 1.15,
  predSpeed: 0.75,
  sharkRadius: 0.38,         // scaled by size

  // hunger
  hungerStart: 0.2,
  hungerDrainPerBeat: 0.0006,
  fishFood: 0.021,
  juvFood: 0.075,

  // streams
  reverseWarnBeats: 4,

  // jump / launch
  orbitGap: 1.5,
  launchSpeed: 3.0,          // x speedScale: ~6 units/beat at the default
  launchRange: 110,
  aimTolerance: 1.6,         // a launch counts as aimed at a storm within this margin
  homingTurn: 0.13,          // rad per unit of speedScale per beat (grows while homing)

  // death
  deathBeats: 3,

  // world
  cell: 40,
  stormChance: 0.85,
};
