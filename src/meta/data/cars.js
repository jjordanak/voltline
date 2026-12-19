// Voltline meta — car roster (02 §3). Base stats are multipliers over the gameplay baseline: a stock Nib is 1.00.

/** Class ids in ascending order. */
export const CLASS_IDS = ['C', 'B', 'A', 'S'];

/**
 * Car classes. `refCar` is the class reference car (REF bot, Rec. PR, medal tables).
 * `licenceRival` is the rival whose defeat grants the licence (0 = held from the start).
 */
export const CLASSES = {
  C: { id: 'C', name: 'Club', role: 'Learn the edge at low speed', refCar: 'nib', licenceRival: 0, typicalPR: 200 },
  B: { id: 'B', name: 'Sport', role: 'Straights become long enough to need real braking', refCar: 'filament',
    licenceRival: 2, typicalPR: 230 },
  A: { id: 'A', name: 'Pro', role: 'Top speed outgrows grip; every corner needs a lift', refCar: 'glint',
    licenceRival: 4, typicalPR: 264 },
  S: { id: 'S', name: 'Hyper', role: 'The limit of the game', refCar: 'arclight', licenceRival: 5, typicalPR: 302 },
};

/**
 * @typedef {Object} CarDef
 * @property {string} id
 * @property {string} name
 * @property {string} classId
 * @property {{motor:number, topSpeed:number, grip:number, stability:number, braking:number, boost:number, mass:number}} base
 * @property {{type:'starter'}|{type:'dealer', afterRival:number}|{type:'prize', rival:number}} source
 * @property {number} price coins in the dealership (0 for the starter and prize cars)
 * @property {string} silhouette brief for the procedural modeller
 * @property {string} character how it drives
 * @property {{paint:string, paint2:string, finish:string, livery:string}} look default look (free cosmetics only)
 */

function car(id, name, classId, b, source, price, look, silhouette, character) {
  return {
    id, name, classId,
    base: { motor: b[0], topSpeed: b[1], grip: b[2], stability: b[3], braking: b[4], boost: b[5], mass: b[6] },
    source, price,
    look: { paint: look[0], paint2: look[1], finish: 'finish.gloss', livery: 'livery.solid' },
    silhouette, character,
  };
}

/** The ten cars, in roster order. Base stat order in the literal: motor, topSpeed, grip, stability, braking, boost, mass. */
export const CARS = [
  car('nib', 'Nib', 'C', [1.00, 1.00, 1.00, 1.00, 1.00, 1.00, 1.00], { type: 'starter' }, 0,
    ['paint.volt_yellow', 'paint.graphite'],
    'Tiny wedge hatchback: short overhangs, upright tail, two oversized round headlights, one light strip across the tail',
    'The reference. Neutral, forgiving, no weakness and no strength'),
  car('thimble', 'Thimble', 'C', [0.94, 0.96, 1.08, 1.12, 1.06, 0.90, 0.92], { type: 'dealer', afterRival: 0 }, 1500,
    ['paint.leaf_green', 'paint.bone_white'],
    'Bubble-roof micro coupe: tall rounded glasshouse, narrow body, bulging round fenders, single centre tail light',
    'Light and sticky. Best C car in corners and under braking, slowest on a straight, small boost'),
  car('ratchet', 'Ratchet', 'C', [1.14, 1.05, 0.95, 0.90, 0.94, 1.15, 1.15], { type: 'dealer', afterRival: 1 }, 2400,
    ['paint.signal_red', 'paint.graphite'],
    'Boxy mini pickup: flat bed, slab sides, square cab, roof light bar',
    'Heavy bruiser. Strong motor, big boost, wins shoving matches; loose and nervous in corners'),
  car('skitter', 'Skitter', 'B', [1.16, 1.11, 1.20, 1.05, 1.18, 1.00, 0.90], { type: 'prize', rival: 2 }, 0,
    ['paint.cobalt', 'paint.bone_white'],
    'Short-wheelbase rally hatch: box wheel arches, roof scoop, big rear spoiler lip, four round rally lights',
    'The agile B car: best grip and brakes in class, light, gives up top speed'),
  car('filament', 'Filament', 'B', [1.22, 1.16, 1.14, 1.00, 1.12, 1.10, 1.00], { type: 'dealer', afterRival: 2 }, 7500,
    ['paint.bone_white', 'paint.signal_red'],
    'Long-bonnet fastback GT: low roof, one thin full-width light blade front and rear',
    'The balanced B car and the class reference'),
  car('anvil', 'Anvil', 'B', [1.45, 1.23, 1.08, 0.92, 1.06, 1.30, 1.25], { type: 'dealer', afterRival: 3 }, 9500,
    ['paint.graphite', 'paint.volt_yellow'],
    'Wide slab-sided muscle coupe: raised bonnet intake, square quad tail lights, squared-off arches',
    'Heaviest car in the game. Most power and biggest boost in class, weakest brakes and stability; a wall in contact'),
  car('glint', 'Glint', 'A', [1.50, 1.38, 1.27, 0.95, 1.24, 1.20, 1.00], { type: 'prize', rival: 4 }, 0,
    ['paint.signal_red', 'paint.bone_white'],
    'Low wedge supercar: cab-forward, sharply folded flat surfaces, vertical light slits',
    'Top-speed A car and the class reference. Fast in a line, average in corners'),
  car('cathode', 'Cathode', 'A', [1.40, 1.29, 1.38, 1.08, 1.32, 1.10, 0.94], { type: 'dealer', afterRival: 4 }, 22000,
    ['paint.cobalt', 'paint.volt_yellow'],
    'Closed-cockpit endurance prototype: dorsal fin, covered rear wheels, U-shaped light signature',
    'The downforce A car: best grip, brakes and stability in class, lower top speed'),
  car('arclight', 'Arclight', 'S', [1.60, 1.48, 1.56, 0.90, 1.50, 1.15, 0.82], { type: 'prize', rival: 5 }, 0,
    ['paint.bone_white', 'paint.cobalt'],
    'Open-wheel single-seater: exposed guide blade, glowing halo ring over the cockpit, tall rear wing',
    'Featherweight. Highest grip and braking in the game, least stable: tiny margin past the limit'),
  car('nullpoint', 'Nullpoint', 'S', [1.90, 1.60, 1.46, 1.00, 1.40, 1.45, 1.05], { type: 'prize', rival: 6 }, 0,
    ['paint.graphite', 'paint.leaf_green'],
    'Teardrop hypercar: fully enclosed wheels, long tapering tail, a glowing seam around the underbody',
    'The champion\'s car. Highest motor, top speed and boost; needs the longest braking distances'),
];

/** Car ids in roster order. */
export const CAR_IDS = CARS.map((c) => c.id);

/** The starter car, owned from the first launch. */
export const STARTER_CAR = 'nib';

const BY_ID = Object.fromEntries(CARS.map((c) => [c.id, c]));

/**
 * Look up a car definition.
 * @param {string} carId
 * @returns {CarDef|null}
 */
export function carDef(carId) {
  return Object.prototype.hasOwnProperty.call(BY_ID, carId) ? BY_ID[carId] : null;
}

/**
 * Cars of one class, in roster order.
 * @param {string} classId
 * @returns {CarDef[]}
 */
export function carsOfClass(classId) {
  return CARS.filter((c) => c.classId === classId);
}
