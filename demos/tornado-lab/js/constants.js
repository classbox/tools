/**
 * Tornado Lab — Shared constants, EF1-EF5 scale metadata, 12 staple asset definitions, and math utilities.
 */

export const WORLD_HALF = 50;          // 100 x 100 world units
export const PLAY_BOUND = 45;          // Playable diorama boundary (+/-45)
export const METERS_PER_UNIT = 2;      // 1 world unit = 2 meters (200 m x 200 m diorama)
export const SOFT_ASSET_CAP = 85;      // Keeps classroom/iPad framerates smooth
export const PATH_MIN_M = 40;          // Minimum tornado path length (m)
export const PATH_MAX_M = 240;         // Maximum tornado path length (m)

export const PHASES = [
  { id: 0, key: 'calm',      label: '1. Calm',              icon: '☀️' },
  { id: 1, key: 'supercell', label: '2. Supercell Forming', icon: '🌩️' },
  { id: 2, key: 'touchdown', label: '3. Funnel Touchdown',  icon: '🌪️' },
  { id: 3, key: 'path',      label: '4. Tornado Path',      icon: '💨', danger: true },
  { id: 4, key: 'aftermath', label: '5. Aftermath',         icon: '🏚️' },
];

export const EF_DATA = {
  1: {
    ef: 1,
    speedRange: '138–178 km/h',
    peakKmh: 160,
    minKmh: 138,
    maxKmh: 178,
    label: 'Moderate',
    color: '#4ade80',
    badgeText: '#052e16',
    desc: 'Trees bend & shed leaves, hay bales roll, mobile homes shift, minor shingle loss.',
    funnelBaseR: 2.0,
    funnelTopR: 5.2,
    influenceR: 8.5,
    windScale: 1.0,
    skyDarken: 0.42,
    greenTint: 0.28,
    swayAmp: 0.9,
  },
  2: {
    ef: 2,
    speedRange: '179–218 km/h',
    peakKmh: 200,
    minKmh: 179,
    maxKmh: 218,
    label: 'Significant',
    color: '#fde047',
    badgeText: '#291a00',
    desc: 'Roofs peel off houses & barns, mobile homes flip, trees snap, cars slide, poles spark.',
    funnelBaseR: 3.2,
    funnelTopR: 7.5,
    influenceR: 11.5,
    windScale: 1.8,
    skyDarken: 0.58,
    greenTint: 0.44,
    swayAmp: 0.75,
  },
  3: {
    ef: 3,
    speedRange: '219–266 km/h',
    peakKmh: 245,
    minKmh: 219,
    maxKmh: 266,
    label: 'Severe',
    color: '#fb923c',
    badgeText: '#2b0d00',
    desc: 'Upper walls tear away, cars & cows lift into orbit, buses roll, power poles snap.',
    funnelBaseR: 4.6,
    funnelTopR: 10.2,
    influenceR: 15.0,
    windScale: 2.8,
    skyDarken: 0.72,
    greenTint: 0.60,
    swayAmp: 0.55,
  },
  4: {
    ef: 4,
    speedRange: '267–322 km/h',
    peakKmh: 295,
    minKmh: 267,
    maxKmh: 322,
    label: 'Devastating',
    color: '#ef4444',
    badgeText: '#fff',
    desc: 'Houses & barns shatter into orbiting planks, trucks & buses tumble, trees thrown.',
    funnelBaseR: 6.5,
    funnelTopR: 13.5,
    influenceR: 19.0,
    windScale: 4.2,
    skyDarken: 0.85,
    greenTint: 0.74,
    swayAmp: 0.38,
  },
  5: {
    ef: 5,
    speedRange: '>322 km/h',
    peakKmh: 350,
    minKmh: 323,
    maxKmh: 380,
    label: 'Incredible Wedge',
    color: '#d946ef',
    badgeText: '#fff',
    desc: 'Massive wedge levels buildings into a huge debris vortex—Storm Shelter stays safe!',
    funnelBaseR: 9.2,
    funnelTopR: 18.5,
    influenceR: 24.5,
    windScale: 6.0,
    skyDarken: 0.94,
    greenTint: 0.86,
    swayAmp: 0.25,
  },
};

export const ASSET_CATEGORIES = [
  { id: 'structures', label: 'Structures' },
  { id: 'vehicles',   label: 'Vehicles' },
  { id: 'farm',       label: 'Farm & Yard' },
  { id: 'nature',     label: 'Nature & Utilities' },
];

export const ASSET_DEFS = {
  house: {
    type: 'house',
    name: 'House',
    icon: '🏠',
    category: 'structures',
    footprint: { w: 4.8, d: 4.0 },
    hint: 'Roof peels EF2 · Walls fail EF3–4 · Leveled EF5',
    variants: 4,
  },
  mobile_home: {
    type: 'mobile_home',
    name: 'Mobile Home',
    icon: '🚐',
    category: 'structures',
    footprint: { w: 5.2, d: 2.3 },
    hint: 'Shifts EF1 · Flips & breaks EF2+',
    variants: 3,
  },
  barn: {
    type: 'barn',
    name: 'Barn',
    icon: '🏚️',
    category: 'structures',
    footprint: { w: 6.2, d: 4.6 },
    hint: 'Roof/loft tears EF2–3 · Shatters EF4+',
    variants: 2,
  },
  storm_shelter: {
    type: 'storm_shelter',
    name: 'Storm Shelter',
    icon: '🛡️',
    category: 'structures',
    footprint: { w: 3.0, d: 2.6 },
    hint: 'Reinforced concrete — survives EF5!',
    variants: 1,
  },
  car: {
    type: 'car',
    name: 'Car',
    icon: '🚗',
    category: 'vehicles',
    footprint: { w: 2.3, d: 1.2 },
    hint: 'Slides EF2 · Lifts & orbits EF3+',
    variants: 5,
  },
  truck: {
    type: 'truck',
    name: 'Semi-Truck',
    icon: '🚛',
    category: 'vehicles',
    footprint: { w: 6.4, d: 1.5 },
    hint: 'Tips in crosswinds EF2 · Tumbles EF4+',
    variants: 3,
  },
  school_bus: {
    type: 'school_bus',
    name: 'School Bus',
    icon: '🚌',
    category: 'vehicles',
    footprint: { w: 5.2, d: 1.4 },
    hint: 'Rolls/tumbles EF3–4 · Lifts EF5',
    variants: 1,
  },
  cow: {
    type: 'cow',
    name: 'Cow',
    icon: '🐄',
    category: 'farm',
    footprint: { w: 1.5, d: 0.9 },
    hint: 'Lifts & orbits EF3+',
    variants: 2,
  },
  hay_bale: {
    type: 'hay_bale',
    name: 'Hay Bale',
    icon: '🌾',
    category: 'farm',
    footprint: { w: 1.2, d: 1.2 },
    hint: 'Rolls & scatters at EF1',
    variants: 1,
  },
  oak_tree: {
    type: 'oak_tree',
    name: 'Oak Tree',
    icon: '🌳',
    category: 'nature',
    footprint: { w: 2.4, d: 2.4 },
    hint: 'Sheds leaves EF1 · Snaps/uproots EF2–3',
    variants: 3,
  },
  pine_tree: {
    type: 'pine_tree',
    name: 'Pine Tree',
    icon: '🌲',
    category: 'nature',
    footprint: { w: 2.0, d: 2.0 },
    hint: 'Flexes EF1 · Snaps EF2–3',
    variants: 3,
  },
  power_pole: {
    type: 'power_pole',
    name: 'Power Pole',
    icon: '⚡',
    category: 'nature',
    footprint: { w: 1.2, d: 1.2 },
    hint: 'Leans & sparks EF2 · Snaps EF3+',
    variants: 1,
  },
};

export const ASSET_LIST = Object.values(ASSET_DEFS);

export const CAMERA_PRESETS = [
  { id: 'birds_eye',    label: "🦅 Bird's-Eye",    pos: [0, 56, 62],    target: [0, 0, 2] },
  { id: 'street_pov',   label: '🏘️ Street POV',    pos: [-30, 5.2, 8.5], target: [10, 2.5, -2] },
  { id: 'storm_chaser', label: '🚙 Storm Chaser',  pos: [34, 7.5, 36],   target: [-4, 6.5, -4] },
  { id: 'follow',       label: '🌪️ Follow Twister', pos: [0, 22, 34],    target: [0, 4, 0] },
];

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * clamp(t, 0, 1);
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export function mulberry32(seed) {
  let a = seed | 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export function angleDiff(a, b) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
