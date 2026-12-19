// Voltline — every constant of 01-gameplay.md §17, plus the track-format limits of §9.
// One place, plain numbers, no logic. Units: metres, seconds, m/s, m/s², degrees where the name says DEG.
// Owner: track engineer. The sim engineer imports from here and may append (keep the section order of §17).

// ---- 1.1 timestep ---------------------------------------------------------------------------------------------
/** Fixed simulation step, seconds (120 Hz). */
export const DT = 1 / 120;
/** Sim ticks per second. */
export const TICK_HZ = 120;
/** At most this many steps per rendered frame; time owed beyond that is discarded. */
export const MAX_STEPS_PER_FRAME = 6;
/** Countdown length before GO, seconds (1.3). */
export const COUNTDOWN_TIME = 3.0;

// ---- 0.2 conventions ------------------------------------------------------------------------------------------
/** Gravity, m/s². */
export const G = 9.81;
/** Lane spacing, metres. */
export const LANE_W = 3.0;
/** Car body length, metres. */
export const CAR_LEN = 4.0;
/** Car body width, metres. */
export const CAR_WID = 1.8;
/** Guide (slide pivot) distance ahead of the car centre, metres. */
export const GUIDE_FWD = 1.4;

// ---- 2.1 / 2.2 car baseline (a stock Nib with neutral tuning) -------------------------------------------------
export const BASE_ACCEL = 24.0;
export const BASE_VTOP = 46.0;
export const BASE_GRIP = 24.0;
export const BASE_BRAKE = 26.0;
export const BASE_STAB = 1.0;
export const BASE_STAB_REC = 0.5;
export const BASE_BOOST_DUR = 1.2;
/** Thrust multiplier during a burst. */
export const BOOST_POW = 1.6;
/** Top-speed multiplier during a burst. */
export const BOOST_TOP = 1.15;
/** Magnet share of grip (does not depend on load). */
export const MAG_SHARE = 0.45;
/** Aero drag coefficient, 1/m. */
export const AERO = 0.0016;
/** Constant rolling drag, m/s². */
export const DRAG_ROLL = 1.0;
/** Magnet drag as a fraction of accel. */
export const MAG_DRAG = 0.06;
/** Motor ramp time base, seconds; multiplied by clamp(accel / MOTOR_RAMP_REF, MOTOR_RAMP_LO, MOTOR_RAMP_HI). */
export const MOTOR_RAMP = 0.09;
export const MOTOR_RAMP_REF = 30;
export const MOTOR_RAMP_LO = 1;
export const MOTOR_RAMP_HI = 2.5;

// ---- 2.5 control ramps and launch -----------------------------------------------------------------------------
export const BRAKE_DELAY = 0.05;
export const BRAKE_RAMP = 0.2;
/** Throttle already held on the GO tick: thrust × this for LAUNCH_HELD_TIME seconds. */
export const LAUNCH_HELD_MUL = 0.85;
export const LAUNCH_HELD_TIME = 0.6;
/** Throttle pressed within this many seconds after GO is a perfect launch. */
export const LAUNCH_PERFECT_WINDOW = 0.2;
export const LAUNCH_PERFECT_MUL = 1.2;
export const LAUNCH_PERFECT_TIME = 0.8;
export const LAUNCH_PERFECT_CU = 10;

// ---- 3 grip, edge, stability, slide, deslot -------------------------------------------------------------------
/** Lower bound of the edge zone (load ratio ρ). */
export const EDGE_LO = 0.85;
/** Upper bound of the edge zone; above it stability drains. */
export const EDGE_HI = 1.0;
/** ρ span over which `over` goes 0 → 1 (3.1). */
export const OVER_SPAN = 0.5;
export const LOAD_MIN = 0.2;
export const LOAD_MAX = 1.8;
/** `light` flag threshold (4.2). */
export const LOAD_LIGHT = 0.7;
/** Below this load, stability does not recover (3.2). */
export const LOAD_FLOAT = 0.35;
/** Banking gain: a_bank = BANK_GAIN · G · tanBank. */
export const BANK_GAIN = 1.5;
export const DRAIN_1 = 5.5;
export const DRAIN_2 = 7.0;
/** Slide angle contributions, degrees. */
export const PHI_EDGE = 10;
export const PHI_OVER = 20;
export const PHI_STAB = 25;
/** Slide angle rates, 1/s. */
export const PHI_RISE = 10;
export const PHI_FALL = 6;
/** Scrub, m/s² per degree of slide: SCRUB_LO up to SCRUB_KNEE degrees, SCRUB_HI beyond. */
export const SCRUB_LO = 0.1;
export const SCRUB_HI = 0.3;
export const SCRUB_KNEE = 10;
/** Deslot penalty, seconds. */
export const DESLOT_TIME = 1.8;
/** Render starts the drop-in this long before the re-slot, seconds. */
export const DESLOT_DROP_IN = 0.4;
/** Minimum ghost (intangible) time after a re-slot, seconds. */
export const GHOST_MIN = 1.2;
/** Hard cap on ghost time, seconds. */
export const GHOST_MAX = 5.0;
/** Re-slot waits while a tangible car is within this many metres, for at most RESLOT_WAIT_MAX seconds. */
export const RESLOT_CLEAR = 6.0;
export const RESLOT_WAIT_MAX = 1.0;

// ---- 4 banking, crests, surfaces, strips ----------------------------------------------------------------------
/** Surface grip multiplier on a slick patch. */
export const SLICK_GRIP = 0.7;
/** Charge strip income, cu per metre travelled along the lane. */
export const STRIP_RATE = 0.3;
/** A crest hazard is marked where kVert < CREST_KV overlaps |kPhys| > CREST_KPHYS (4.2). */
export const CREST_KV = -0.004;
export const CREST_KPHYS = 0.01;

// ---- 5 lane changes -------------------------------------------------------------------------------------------
/** Zone starts at least this far after the previous curve. */
export const ZONE_LEAD_IN = 10;
/** ...or this far after the start line on the first straight. */
export const ZONE_LEAD_IN_LINE = 20;
/** Zone ends at least this far before the next curve. */
export const ZONE_LEAD_OUT = 15;
/** Minimum zone length. */
export const ZONE_MIN = 40;
/** Lane change length along the track, metres. */
export const LC_LEN = 18;
/** Bumper clearance required to start a change, metres. */
export const LC_MARGIN = 2;
/** Started changes per car per zone. */
export const LC_MAX_PER_ZONE = 2;
/** Speed floor used for the change-duration estimate of the clear test, m/s. */
export const LC_MIN_V = 10;
/** Side rub: lateral gap below which a change aborts, metres. */
export const SIDE_RUB_DD = 1.9;
/** Side rub: stability lost by the aborting car. */
export const SIDE_RUB_STAB = 0.1;
/** Side rub: speed multiplier for the aborting car. */
export const SIDE_RUB_SPEED = 0.97;

// ---- 6 contact and drafting -----------------------------------------------------------------------------------
/** Lateral separation below which two cars can touch, metres. */
export const CONTACT_DD = 1.7;
/** Closing speed below which contact is a push, m/s. */
export const BUMP_PUSH_DV = 1.5;
export const RESTITUTION = 0.25;
/** Stability hit per m/s of closing speed. */
export const BUMP_HIT = 0.03;
export const BUMP_FRONT_FACTOR = 1.0;
export const BUMP_FRONT_CAP = 0.5;
export const BUMP_REAR_FACTOR = 1.5;
export const BUMP_REAR_CAP = 0.75;
/** Per-pair cooldown after a bump, seconds. */
export const BUMP_COOLDOWN = 0.35;
/** Slide kick on a bump: BUMP_PHI_KICK degrees × min(1, closing / BUMP_PHI_KICK_DV). */
export const BUMP_PHI_KICK = 6;
export const BUMP_PHI_KICK_DV = 8;
/** `bump{kind:'push'}` events at most this often per pair, seconds. */
export const PUSH_EVENT_INTERVAL = 0.5;
/** Contact resolution passes per tick. */
export const CONTACT_PASSES = 3;
export const DRAFT_LEN = 28;
export const DRAFT_FULL = 6;
export const DRAFT_AERO = 0.5;
export const DRAFT_MIN_V = 15;
export const DRAFT_CHARGE = 3;
/** Lateral tolerance for drafting, metres. */
export const DRAFT_DD = 1.0;

// ---- 7 boost --------------------------------------------------------------------------------------------------
/** Meter capacity, cu. */
export const METER_MAX = 75;
/** One cell, cu. */
export const CELL_CU = 25;
export const CELLS = 3;
/** Default starting charge, cu. */
export const START_CU = 25;
/** Edge charge at edge = 1, cu/s. */
export const EDGE_CHARGE = 6;
/** No edge charge (and no edge score) above this ρ. Also the upper bound of the `edgeTime` band. */
export const EDGE_CHARGE_RHO_MAX = 1.15;
export const BONUS_CLEAN_LAP = 10;
export const BONUS_OVERTAKE = 5;
/** Overtake bonus at most once per rival per this many seconds. */
export const BONUS_OVERTAKE_COOLDOWN = 10;
/** A boost request with too little charge stays live this long, seconds. */
export const BOOST_BUFFER = 0.35;
/** Remaining burst time is capped at this many burst lengths. */
export const BOOST_STACK_MAX = 3;

// ---- 8 input (CSS pixels, milliseconds; used by src/ui) -------------------------------------------------------
export const FLICK_LANE_PX = 28;
export const FLICK_BOOST_PX = 34;
export const FLICK_WINDOW_MS = 180;
export const FLICK_DOMINANCE = 1.5;
export const FLICK_REFRACTORY_MS = 120;
export const FLICK_REFRACTORY_BOOST_MS = 250;
/** A flick recognised within this long of pointer-down makes the pointer gesture-only. */
export const FLICK_GESTURE_ONLY_MS = 150;
/** Gesture-only pointer becomes a hold after moving less than FLICK_HOLD_PX for FLICK_HOLD_MS. */
export const FLICK_HOLD_PX = 6;
export const FLICK_HOLD_MS = 100;

// ---- 9 track format -------------------------------------------------------------------------------------------
/** Table sample step target, metres (N = round(L), ds = L / N). */
export const SAMPLE_STEP = 1;
/** kPhys = mean of kGeom over this many samples (odd). */
export const K_SMOOTH_SAMPLES = 9;
/** tanBank = tan of the mean roll over this many samples (odd). */
export const BANK_SMOOTH_SAMPLES = 13;
/** Shoulder outside the outer lane centres, metres. Deck half-width = (lanes − 1)/2 · LANE_W + DECK_SHOULDER. */
export const DECK_SHOULDER = 2.0;
export const PIECE_S_MIN = 5;
export const PIECE_S_MAX = 400;
export const PIECE_R_MIN = 10;
export const PIECE_R_MIN_4LANE = 12;
export const PIECE_R_MAX = 60;
export const PIECE_A_MIN = 15;
export const PIECE_A_MAX = 270;
export const PIECE_ARC_MIN = 5;
export const BANK_MIN_DEG = -10;
export const BANK_MAX_DEG = 30;
/** Banking only on curves of at least this radius. */
export const BANK_R_MIN = 20;
/** Negative (off-camber) bank only from this difficulty up. */
export const OFF_CAMBER_MIN_DIFFICULTY = 4;
/** Closure tolerance, metres. */
export const CLOSE_TOL = 0.01;
export const TRACK_LEN_MIN = 400;
export const TRACK_LEN_MAX = 2400;
export const TRACK_GRIP_MIN = 0.8;
export const TRACK_GRIP_MAX = 1.0;
/** Auto-close: the two auto straights need |sin(θa − θb)| of at least this, and solve to at least AUTO_MIN_LEN. */
export const AUTO_MIN_SIN = 0.2;
export const AUTO_MIN_LEN = 10;
/** Same-direction curves separated by a straight shorter than this are one corner. */
export const CORNER_MERGE_GAP = 10;
/** Corner severity thresholds on vRef (m/s): ≥ [0] → 1, ≥ [1] → 2, ≥ [2] → 3, ≥ [3] → 4, else 5. */
export const SEVERITY_VREF = [35, 29, 23, 18.5];
export const SLICK_LEN_MIN = 15;
export const SLICK_LEN_MAX = 40;
/** No slick within this many metres after the start line. */
export const SLICK_AFTER_LINE = 40;
export const STRIP_LEN_MIN = 30;
export const STRIP_LEN_MAX = 60;
export const STRIP_TOTAL_MAX = 150;
/** Design height of a bridge deck above the lower road. */
export const BRIDGE_HEIGHT = 6.0;
/** Minimum height difference where two parts of the track overlap in plan. */
export const BRIDGE_MIN_CLEAR = 5.0;
/** Self-clearance is checked for sample pairs at least this far apart along the track. */
export const CLEAR_MIN_SEP = 40;
/** Plan distance that needs no height separation: deck width + this. */
export const CLEAR_MARGIN = 4;
/** Bank limit inside an overlap region, degrees. */
export const BRIDGE_BANK_MAX_DEG = 10;
export const GRADE_MAX = 0.12;
export const KV_MIN = -0.012;
export const KV_MAX = 0.02;
/** Grid slot k sits at station −(GRID_FIRST + GRID_GAP · k). */
export const GRID_FIRST = 6;
export const GRID_GAP = 7;
export const GRID_SLOTS = 6;
/** The last piece (the grid) is a straight of at least this length. */
export const GRID_PIECE_MIN = 45;
/** Lane of grid slot k, by lane count. */
export const GRID_LANES = Object.freeze({
  2: Object.freeze([0, 1, 0, 1, 0, 1]),
  3: Object.freeze([1, 0, 2, 1, 0, 2]),
  4: Object.freeze([1, 2, 0, 3, 1, 2]),
});
/** Timing sectors per lap (three equal thirds of L, 13.1). */
export const SECTORS = 3;
/** Checkpoint spacing for gaps and margins, metres (13.1). */
export const CHECKPOINT_STEP = 50;

// ---- 12 generator ---------------------------------------------------------------------------------------------
/** Lattice spacing, metres. */
export const GEN_LATTICE = 30;

// ---- 13 modes -------------------------------------------------------------------------------------------------
export const FINISH_TIMEOUT = 30;
/** A finished car becomes intangible this long after finishing and brakes to FINISHED_SPEED (1.3). */
export const FINISHED_TANGIBLE_TIME = 1.0;
export const FINISHED_SPEED = 15;
/** An eliminated car is removed after this many seconds (1.3). */
export const ELIMINATED_REMOVE_TIME = 1.5;
/** Overtake hysteresis, metres. */
export const OVERTAKE_HYST = 2;
/** An overtake is tagged `draft` if the passer drafted within this many seconds. */
export const OVERTAKE_DRAFT_WINDOW = 2.0;
/** Edge Run points per metre on the edge. */
export const EDGE_PTS = 20;
export const EDGE_CHAIN_HOT = 0.25;
export const EDGE_CHAIN_STEP = 0.5;
export const EDGE_CHAIN_MAX = 5.0;
export const EDGE_CHAIN_COLD = 0.08;
export const RUSH_TRAFFIC = 5;
export const RUSH_TRAFFIC_2LANE = 4;
export const RUSH_LEVEL_PASSES = 4;
export const RUSH_FV_BASE = 0.66;
export const RUSH_FV_STEP = 0.03;
export const RUSH_FV_MAX = 0.92;
export const RUSH_RHO_BASE = 0.45;
export const RUSH_RHO_STEP = 0.04;
export const RUSH_RHO_MAX = 0.8;
export const RUSH_RECYCLE_BEHIND = 50;
/** Re-placement distance (01 §13.8 prints a flat +240 m; DECISIONS 2026-12-13 review-core): RUSH_RECYCLE_TIME
 * seconds ahead at the player's speed (averaged over RUSH_RECYCLE_TAU s), never less than RUSH_RECYCLE_AHEAD m,
 * plus RUSH_RECYCLE_STEP · int(rng · RUSH_RECYCLE_STEPS). */
export const RUSH_RECYCLE_AHEAD = 120;
export const RUSH_RECYCLE_TIME = 4;
export const RUSH_RECYCLE_TAU = 3;
export const RUSH_RECYCLE_STEP = 20;
export const RUSH_RECYCLE_STEPS = 4;

// ---- 15 interfaces --------------------------------------------------------------------------------------------
/** Spacing of ghost gates in 01 §15.6 (kept for reference; SPEC.md makes 03 §5 the ghost format). */
export const GHOST_GATE = 10;
/** Reference driver target ratio (15.7). */
export const REF_RHO = 0.96;

// ---- appended by the sim engineer (src/core/sim) -------------------------------------------------------------
/** Raised whenever lap times can change (physics, tick order, track tables). Ghost links carry it (03 §5.3). */
export const SIM_VERSION = 1;
/** Overtake Rush: traffic starts at stations RUSH_START_FIRST + k·RUSH_START_GAP (13.8). */
export const RUSH_START_FIRST = 60;
export const RUSH_START_GAP = 50;
/** From this pace level a traffic car entering a zone arms a lane change with probability RUSH_LANE_CHANCE. */
export const RUSH_LANE_LEVEL = 3;
export const RUSH_LANE_CHANCE = 0.3;
/** Re-placement: no curve within RUSH_SPAWN_STRAIGHT m, no car within RUSH_SPAWN_CLEAR m in the lane, and a
 * lane free of traffic within ±RUSH_FREE_LANE m (13.8). */
export const RUSH_SPAWN_STRAIGHT = 10;
export const RUSH_SPAWN_CLEAR = 30;
/** 01 prints ±25 m; it is RUSH_WALL_HOLD + 2 m here so that a placement never starts a wall the run-time rule
 * below would have to undo (stricter, so 01's ±25 m still holds). */
export const RUSH_FREE_LANE = 36;
/** Run-time free lane (01 §13.8 extended to the whole run, DECISIONS 2026-12-13 review-core): traffic cars that
 * between them claim every lane never span less than RUSH_WALL_GAP m (centre to centre). The rear car of such a
 * set holds back: its speed is capped at v_front + RUSH_WALL_K·(gap − RUSH_WALL_HOLD), never below
 * RUSH_WALL_FLOOR·v_front (the hold point is a few metres past the rule, for brake lag when the front car slows
 * into a corner); cars further ahead than RUSH_WALL_LOOK m are not looked at. */
export const RUSH_WALL_GAP = 30;
export const RUSH_WALL_HOLD = 34;
export const RUSH_WALL_K = 0.5;
export const RUSH_WALL_FLOOR = 0.5;
export const RUSH_WALL_LOOK = 90;
/** Traffic speed profiles are built once at this ratio and scaled by sqrt(ρ_t / this) (03 §1.13). */
export const RUSH_PROFILE_RHO = 0.8;
/** Safety net (no design rule): a race still going this many seconds after GO is ended as it stands. */
export const MAX_RACE_TIME = 1800;
/** A deslot within this many seconds of a bump or side rub is reported with cause "bump" (6.1). */
export const BUMP_BLAME_TIME = 1.0;
/** Elimination: the event ends this long after the last human is eliminated (13.5). */
export const ELIM_PLAYER_OUT_TIME = 1.5;
/** nearSaves: stability at or below LO × stabMax, later back to HI × stabMax without a deslot (15.5). */
export const NEAR_SAVE_LO = 0.1;
export const NEAR_SAVE_HI = 0.5;
/** A finished car lifts when its load ratio passes this, and cruises at FINISHED_SPEED below it. */
export const FINISHED_RHO = 0.7;
/** After the flag (R1-CORE-03; DECISIONS 2026-12-13 review-core): a FINISHED car follows the nearest solid car
 * ahead in its lane (within FINISHED_LOOK m) at a bumper gap of at least FINISHED_GAP m: its speed is held to
 * √(v_ahead² + 2·brake·(gap − FINISHED_GAP − FINISHED_GAP_T·v)), and while closer than that, below v_ahead. */
export const FINISHED_GAP = 3;
export const FINISHED_GAP_T = 0.25;
export const FINISHED_LOOK = 60;
/** Marshal (01 §14.2 #4, R1-CORE-02; DECISIONS 2026-12-13 review-core): after GO, a slotted car below MARSHAL_V m/s
 * for MARSHAL_TICKS ticks in a row while a launched, tangible car waits behind it in its lane (bumper gap below
 * MARSHAL_WAIT_GAP m, speed below MARSHAL_WAIT_V) becomes a ghost. It turns solid again once it moves (above
 * MARSHAL_GO_V) and nobody overlaps it or comes up behind it within MARSHAL_CLEAR_GAP m + MARSHAL_CLEAR_T s of
 * closing speed. */
export const MARSHAL_V = 0.5;
export const MARSHAL_TICKS = 240;
export const MARSHAL_WAIT_GAP = 12;
export const MARSHAL_WAIT_V = 3.0;
export const MARSHAL_GO_V = 1.0;
export const MARSHAL_CLEAR_GAP = 6;
export const MARSHAL_CLEAR_T = 1.0;
