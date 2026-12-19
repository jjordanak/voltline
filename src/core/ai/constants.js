// Voltline — constants of the AI drivers (03-competitive.md §10 and the sections it points to). Plain numbers,
// no logic. Ticks are sim ticks of 1/120 s.

// ---- 1.2 cadence ------------------------------------------------------------------------------------------------
/** A driver decides every 4 ticks (30 Hz); car i decides when (tick + i) mod 4 == 0. */
export const AI_DECISION_TICKS = 4;
/** A throttle decision takes effect this many ticks after it is made. */
export const AI_OWN_LAT = 5;
/** Once pressed, the throttle normally stays pressed this long. */
export const AI_PULSE_MIN = 10;
/** Once released, the throttle stays released at least this long; also the hard minimum between any two changes. */
export const AI_LIFT_MIN = 6;
/**
 * A fresh press is only started when a pulse of this length fits under the profile (the driver commits to
 * AI_PULSE_MIN). The difference is hysteresis: it keeps corner tapping near 4 presses per second, a rate a thumb
 * can produce (03 §1.2, acceptance 7), at the cost of a slightly larger speed ripple.
 */
export const AI_PRESS_FIT = 14;
/** Perception ring: 48 decision ticks = 1.6 s. */
export const AI_RING = 48;
/** Decision ticks per second. */
export const AI_DECISION_HZ = 30;
/** Lane choice runs every third decision tick (10 Hz). */
export const AI_LANE_EVERY = 3;

// ---- 1.3 / 1.4 track analysis and profiles -----------------------------------------------------------------------
/** Seconds one cu is worth in the lane cost (one cell = 0.30 s). */
export const CU_VALUE = 0.012;
/** Profile cap as a multiple of vTop. */
export const AI_VCAP = 1.3;
/** Floor of the planning deceleration, m/s². */
export const AI_BRAKE_FLOOR = 2.0;
/** Window of the "lowest braking-curve speed ahead" table, metres. */
export const AI_AHEAD_M = 150;

// ---- 1.5 forward model ---------------------------------------------------------------------------------------------
/** Horizon of the pulse test in ticks (0.6 s). */
export const AI_HORIZON_TICKS = 72;
/** Longest forward simulation of a boost window test, ticks. */
export const AI_BOOST_HORIZON_TICKS = 420;

// ---- 1.6 skill -------------------------------------------------------------------------------------------------------
export const SKILL_MIN = 0.45;
export const SKILL_MAX = 1.10;
/** The REF bot's target ratio (peak of its ripple). */
export const REF_RHO_STAR = 1.02;
/** Bounds of the pace solve. */
export const RHO_STAR_MIN = 0.55;
export const RHO_STAR_MAX = 1.10;
/** The Edge Run REF variant. */
export const EDGE_REF_RHO_STAR = 1.06;
export const EDGE_REF_FLOOR = 0.55;
/** Pace contract of 02 §1.4: lap = PL / (PACE_A + PACE_B·skill). */
export const PACE_A = 0.86;
export const PACE_B = 0.14;
/** Pace solve: tolerance on lap time and most iterations (sim method); bisection steps (model method). */
export const PACE_TOL = 0.004;
export const PACE_ITER = 5;
export const PACE_MODEL_STEPS = 14;

// ---- 1.7 noise, pressure -----------------------------------------------------------------------------------------------
export const F_MIN = 0.80;
export const F_MAX = 1.20;
export const CORNER_F_MIN = 0.90;
export const CORNER_F_MAX = 1.05;
export const EB_MAX = 0.15;
/** Under pressure: a car within this many seconds behind for PRESSURE_HOLD seconds. */
export const PRESSURE_GAP = 1.0;
export const PRESSURE_HOLD = 3.0;

// ---- 1.8 mistakes --------------------------------------------------------------------------------------------------------
export const MISTAKE_CAP = 0.15;
/** A speed-raising mistake becomes an early lift when a car is this close ahead in the same lane. */
export const PUNT_GUARD = 14;

// ---- 1.9 traffic -----------------------------------------------------------------------------------------------------------
export const LEAD_RANGE = 60;
export const NO_PUNT_GAP = 3.0;
export const NO_PUNT_LOOK = 30;
export const PUSH_CLOSING = 1.2;
export const BUMP_CLOSING = 3.0;
export const BUMP_INTERVAL = 8.0;
export const BUMP_CORNER_MARGIN = 40;
/** Lane choice: a car ahead below this speed (m/s) that I would reach before the next zone's window closes
 * makes its lane cost this many seconds (a stopped car on the line). */
export const STOPPED_V = 3.0;
export const STOPPED_COST = 5.0;

// ---- 1.10 lanes --------------------------------------------------------------------------------------------------------------
/** Lane choice window opens this far before a zone. */
export const LANE_WINDOW = 120;
export const LANE_HYST = 0.04;
export const LANE_SWITCH_COST = 0.03;
export const DEFEND_GAIN = 0.30;
export const DIVE_GAIN = 0.20;
export const DRAFT_GAIN = 0.10;
export const DIVE_RANGE = 15;
export const ATTACK_RANGE = 25;
export const ATTACK_CLOSING = 0.5;
export const ATTACK_NEAR = 10;
/** Defence limits 3 and 4 of 1.10.4. */
export const DEFEND_GAP = 2.0;
export const DEFEND_GAP_T = 0.30;
export const DEFEND_LATE_WINDOW = 28;
export const DEFEND_LATE_RANGE = 8;
export const DEFEND_EXTRA_DELAY = 0.10;
/** Lapped car: moves over when the lapping car is this close at a zone and a lane this cheap is free. */
export const LAPPED_RANGE = 15;
export const LAPPED_MAX_LOSS = 0.3;
/** No chop: clear distance behind in the target lane = CAR_LEN + CHOP_MARGIN + CHOP_T × its speed. */
export const CHOP_MARGIN = 2.0;
export const CHOP_T = 0.25;
/** The armed-lane indicator of 1.10.5 is a stretch item: off unless the host says the renderer draws it. */
export const AI_SEES_ARMED = false;

// ---- 1.11 boost -----------------------------------------------------------------------------------------------------------------
export const BOOST_NEED = Object.freeze({ saver: 1.0, standard: 0.8, early: 0.8, wild: 0.5 });
export const BOOST_MIN_CU = Object.freeze({ saver: 75, standard: 50, early: 25, wild: 25 });
/** No new burst while more than this much of one is left (except on the final lap). */
export const BOOST_STACK_T = 0.3;
export const ATTACK_BOOST_NEAR = 3;
export const ATTACK_BOOST_FAR = 20;
export const ATTACK_BOOST_ZONE = 40;

// ---- 1.12 start, governor, recovery ------------------------------------------------------------------------------------------------
export const START_SIGMA = 0.06;
export const START_MIN = 0.05;
export const REF_START = 0.10;
export const GOV_HI = 0.60;
export const GOV_FLOOR = 0.35;
export const GOV_F_LO = 0.97;
export const GOV_F_MIN = 0.94;
export const GOV_RELEASE_RHO = 0.92;
export const GOV_RELEASE_STAB = 0.50;
export const RATTLE_F = 0.96;
export const RATTLE_K = 1.3;
export const ANGRY_F = 1.02;
export const ANGRY_K = 1.5;

// ---- 1.14 pack assist ---------------------------------------------------------------------------------------------------------------
export const ASSIST_EASE = 0.08;
export const ASSIST_PUSH = 0.04;
export const ASSIST_AHEAD_0 = 2.0;
export const ASSIST_AHEAD_SPAN = 4.0;
export const ASSIST_BEHIND_0 = 3.0;
export const ASSIST_BEHIND_SPAN = 5.0;
/** Pack-assist strength by career league (index = league); 0 everywhere else. */
export const ASSIST_BY_LEAGUE = Object.freeze([0, 1.0, 0.75, 0.5, 0.25, 0, 0]);

// ---- 1.16 tiers -----------------------------------------------------------------------------------------------------------------------
/** Skill labels for free play and Versus fillers. */
export const SKILL_TIERS = Object.freeze([
  Object.freeze({ id: 'rookie', label: 'Rookie', skill: 0.55 }),
  Object.freeze({ id: 'club', label: 'Club', skill: 0.65 }),
  Object.freeze({ id: 'pro', label: 'Pro', skill: 0.78 }),
  Object.freeze({ id: 'expert', label: 'Expert', skill: 0.90 }),
  Object.freeze({ id: 'master', label: 'Master', skill: 1.00 }),
]);
/** Skill step between the k-th and (k+1)-th best driver of a field (02 §1.4). */
export const FIELD_SKILL_STEP = 0.03;
