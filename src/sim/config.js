// All gameplay tuning lives here. Distances are in "stream units" (1 = spacing
// between adjacent streams); speeds are distance per BEAT.
export const CFG = {
  // tempo
  baseBpm: 84,
  maxBpm: 170,
  creepPerBeat: 0.005,       // default tempo rise: +0.5% per beat (a setting: 0 .. 1.5%)
  maxCreepPerBeat: 0.015,
  flounderDrop: 0.25,        // 'flounder' mode: tempo falls by 25% on an off-beat move
  offbeatMode: 'slow',       // 'slow' (default): off-beat moves happen slowly; 'flounder': stuck, tempo drops
  slowGlideBeats: 2,         // 'slow' mode: an off-beat lane change takes two whole beats
  windupBeats: 2,            // 'slow' mode: an off-beat launch leaves after a two-beat wind-up

  // rhythm judgement
  windowBeats: 0.34,         // default +/- fraction of a beat (a setting: 0.10 .. 0.50; 0.5 = all on-beat)
  windowMinSec: 0.09,        // never tighter than +/- 90 ms
  perfectFrac: 0.4,          // inner 40% of the window = PERFECT

  // movement
  ringR0: 3.0,
  ringSpacing: 1.25,
  glideBeats: 0.5,
  flounderBeats: 2,
  // Speeds below are relative (player = 1). The Sim multiplies all movement by
  // sim.speedScale (default 2) and, in jump view, by sim.prepScale.
  playerSpeed: 1.0,
  playerRadius: 0.4,
  defaultSpeedScale: 2,
  defaultPrepScale: 1,

  // lowfish: slowfish (resting, food) and blowfish (armed, lethal)
  fishSpeed: 0.09,           // resting and armed alike: a slow drifting maze
  fishRestRadius: 0.24,      // a slowfish: slim, deflated
  fishSwellRadius: 0.34,     // a slowfish about to wake has swollen to this
  fishArmedRadius: 0.45,     // a blowfish: fat (body 0.36), spiky (spine tips 0.52), inside its lane
  wakeMinSec: 34,            // slowfish wake 34-68 s of play after you first enter a storm (x difficulty)
  wakeMaxSec: 68,
  wakeWarnBeats: 6,
  armedBeats: 24,            // a woken blowfish sinks away 24-35 beats after arming (gate fish stay)

  // rival sharks
  juvSpeed: 1.15,
  predSpeed: 0.75,
  playerHalfLen: 0.9,        // the player's drawn half-length (nose to tail tip ~1.8 units)
  playerFit: 1.05,           // drawn shark span (fins included) in world units: lane is 1.25
  predFit: 1.2,              // the widest predator span, still inside its lane

  // hunger
  hungerStart: 0.2,
  hungerDrainPerBeat: 0.0006,
  fishFood: 0.027,           // tuned with the 0.5%/beat tempo rise: a win takes ~200 beats
  juvFood: 0.09,

  // jump / launch
  orbitGap: 1.5,
  launchSpeed: 3.0,          // x speedScale: ~6 units/beat at the default
  launchRange: 200,          // a straight line reaches storms this far away (long flights speed up)
  aimTolerance: 0.25,        // capture = the line crosses the outer lane band plus this much (no aim assist)
  approachBeats: 0.9,        // the final approach starts about this many beats of flight before impact
  approachMin: 2.5,          // ... but at least / at most this far (units)
  approachMax: 5,
  arrivalMaxShift: 3,
  fig8Chance: 0.15,          // share of storms (never the first) that are figure-8s: two lobes, one shared outer lane
  fig8Rho: 0.9,              // waist fillet radius of a figure-8's outer lane (small: a short waist, the lobes nearly touch)
  fig8OrbitRho: 1.4,         // waist fillet radius of its launch orbit
  fig8HalfGap: 0.5,          // half the gap between the two sides of the outer lane at the waist (they touch and shear)
  waistReach: 0.45,          // the waist crossing works where the sides are within 2 x (halfGap + this) of each other        // the arrival may move at most this far along the outer lane from the true impact
  arrivalMaxAngle: 0.3,      // ... or this many radians of it (~17 degrees), whichever is smaller
  arrivalSafeBeats: 8,       // a safe arrival keeps hostiles clear for this many beats with no input
  arrivalMargin: 0.6,        // ... by at least this much beyond touching

  // death
  deathBeats: 3,

  // world
  cell: 40,
  stormChance: 0.85,
};
