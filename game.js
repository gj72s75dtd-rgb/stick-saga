/* =========================================================
   STICK SAGA  —  A six-city stick-figure RPG
   Single-file vanilla JS / Canvas game.
   =========================================================
   Sections:
     1.  Constants & utility helpers
     2.  Save / load system
     3.  Game state factory
     4.  City data (6 cities, all locations)
     5.  Quest definitions (mayor x6, artifacts x6, locals)
     6.  Input system
     7.  Rendering: world, characters, decorations
     8.  World logic: movement, doors, NPCs, day cycle
     9.  UI: HUD updates, modals, building actions
     10. Activities: jobs, gym, classes, gambling, combat,
         property, banking, commodities, etc.
     11. Bus / city travel
     12. Mini-game implementations
     13. Boot, autosave, main loop
   ========================================================= */

'use strict';

/* ============================================================
   1. CONSTANTS & UTILITIES
   ============================================================ */

const W = 960, H = 600;
const TILE = 40;
const MAP_COLS = 24, MAP_ROWS = 15;
const PLAYER_BASE_SPEED = 130;
const SAVE_KEY = 'stickSaga.save.v2';
const TICK = 1000 / 60;
const MINUTES_PER_SECOND = 1.5;
const DAY_START_MIN = 8 * 60;
const SLEEP_END_MIN = 8 * 60;

// Layout zones (T-shaped city: horizontal main road + vertical south road)
const SKY_TOP = 0;
const NORTH_BUILDINGS_Y = 60;     // upper building row sits here
const NORTH_BUILDINGS_H = 170;
const NORTH_SIDEWALK_Y = 230;     // sidewalk strip
const NORTH_SIDEWALK_H = 40;
const ROAD_Y = 270;               // horizontal road (T crossbar)
const ROAD_H = 80;
const SOUTH_SIDEWALK_Y = 350;
const SOUTH_SIDEWALK_H = 40;
const SOUTH_BUILDINGS_Y = 390;
const SOUTH_BUILDINGS_H = 170;
const SOUTH_GROUND_Y = 560;
const SOUTH_GROUND_H = 40;

// Vertical road forming the stem of the T — runs from the south sidewalk
// down to the bottom of the canvas, splitting the south buildings.
const VROAD_W = 80;
const VROAD_X = (W - VROAD_W) / 2;          // 440
const VROAD_X2 = VROAD_X + VROAD_W;          // 520
const VROAD_Y = SOUTH_SIDEWALK_Y;            // top: meets the horizontal road's south curb
const VROAD_H = H - VROAD_Y;                 // 250
// Vertical sidewalks flanking the vertical road
const VSIDE_W = 30;
const VSIDE_LEFT_X = VROAD_X - VSIDE_W;      // 410
const VSIDE_RIGHT_X = VROAD_X2;              // 520
// South-row building gap (centered on the T stem)
const SOUTH_GAP_LEFT = VSIDE_LEFT_X;         // 410 — last x for left-half buildings
const SOUTH_GAP_RIGHT = VSIDE_RIGHT_X + VSIDE_W; // 550 — first x for right-half buildings

// Vehicle definitions (movement speed multipliers + costs)
const VEHICLES = {
  none:       { name: 'On foot',       speedMul: 1.0,  fareMul: 1.0,  cost: 0 },
  skateboard: { name: 'Skateboard',    speedMul: 1.45, fareMul: 1.0,  cost: 80 },
  bike:       { name: 'Bicycle',       speedMul: 1.85, fareMul: 0.95, cost: 350 },
  shittycar:  { name: 'Beater Car',    speedMul: 2.4,  fareMul: 0.7,  cost: 3500 },
  nicecar:    { name: 'Sports Car',    speedMul: 3.4,  fareMul: 0.4,  cost: 25000 },
};

// Housing tiers — applied per-city (state.properties[cid])
const HOUSING_TIERS = [
  { tier: 0, name: 'No place',         enRecover: 50,  hpRecover: 10, sleepFull: false, cost: 0 },
  { tier: 1, name: 'Shitty Apartment', enRecover: 70,  hpRecover: 25, sleepFull: false, cost: 4000 },
  { tier: 2, name: 'Decent Apartment', enRecover: 100, hpRecover: 50, sleepFull: true,  cost: 18000 },
  { tier: 3, name: 'Condo',            enRecover: 100, hpRecover: 75, sleepFull: true,  cost: 60000 },
  { tier: 4, name: 'Penthouse',        enRecover: 100, hpRecover: 100,sleepFull: true,  cost: 200000 },
];

const Util = {
  clamp: (v, a, b) => Math.max(a, Math.min(b, v)),
  rand: (a, b) => Math.random() * (b - a) + a,
  randi: (a, b) => Math.floor(Math.random() * (b - a + 1)) + a,
  pick: arr => arr[Math.floor(Math.random() * arr.length)],
  fmtMoney: n => '$' + Math.round(n).toLocaleString('en-US'),
  fmtTime: m => {
    let h = Math.floor(m / 60) % 24, mm = Math.floor(m % 60);
    const ampm = h >= 12 ? 'pm' : 'am';
    h = h % 12; if (h === 0) h = 12;
    return `${h}:${String(mm).padStart(2,'0')}${ampm}`;
  },
};

/* ============================================================
   2. SAVE / LOAD
   ============================================================ */

// Storage is unavailable in some sandboxed iframes. Wrap every access in
// try/catch and fall back to an in-memory blob so the boot path never throws.
let _memSave = null;
function _hasLS() {
  try {
    return typeof localStorage !== 'undefined' && localStorage !== null;
  } catch(e) { return false; }
}
const Save = {
  write(state) {
    const json = JSON.stringify(state);
    _memSave = json;
    if (!_hasLS()) return;
    try { localStorage.setItem(SAVE_KEY, json); }
    catch(e) { /* storage blocked; in-memory copy already set */ }
  },
  read() {
    if (_hasLS()) {
      try {
        const raw = localStorage.getItem(SAVE_KEY);
        if (raw) return JSON.parse(raw);
      } catch(e) { /* fall through to memory */ }
    }
    if (_memSave) {
      try { return JSON.parse(_memSave); } catch(e) { return null; }
    }
    return null;
  },
  clear() {
    _memSave = null;
    if (!_hasLS()) return;
    try { localStorage.removeItem(SAVE_KEY); } catch(e) {}
  },
  has() {
    if (_memSave) return true;
    if (!_hasLS()) return false;
    try { return !!localStorage.getItem(SAVE_KEY); }
    catch(e) { return false; }
  },
};

/* ============================================================
   3. GAME STATE
   ============================================================ */

function makeFreshState(name = 'Stick') {
  return {
    name,
    version: 2,
    day: 1,
    minutes: DAY_START_MIN,
    cityId: 'stickville',
    pos: { x: 200, y: 250 },
    facing: 'down',
    stats: {
      hp: 100, hpMax: 100,
      en: 100, enMax: 100,
      str: 1, int: 1, cha: 1,
    },
    cash: 200,
    bank: 0,
    debt: 0,
    vehicle: 'none',
    inventory: {},
    properties: {},                    // cityId -> housing tier 0..4
    jobs: {},                          // jobId -> { level, shifts }
    edu: { classesPassed: 0 },
    quests: {},                        // questId -> { stage, vars, done }
    artifacts: {},                     // cityId -> true if found
    flags: { tutorialSeen: false },
    rep: {
      stickville: 0, port: 0, mount: 0, neo: 0, dunes: 0, holm: 0,
    },
    mayors: {},
    commodities: {
      fish: 0, lumber: 0, ore: 0, gems: 0, chips: 0, spice: 0,
    },
    npcQuests: {},                     // npcId -> { stage, vars }
    timestamp: Date.now(),
  };
}

let state = null;

/* ============================================================
   4. CITY DATA
   ============================================================
   Each city has:
     id, name, biome, palette
     buildings: list of { id, x, y, w, h, label, type, color }
     bg: function(ctx) for decorative background drawing
     spawn: default arrival position
   "type" links to BUILDING_DEFS for menu actions. */

const PAL = {
  stickville: { sky:'#f3eedc', road:'#9c917a', grass:'#c8c39d', accent:'#d23a2c' },
  port:       { sky:'#cfe6f0', road:'#9aa4ac', grass:'#a9d4c4', accent:'#2563a8' },
  mount:      { sky:'#e8edf2', road:'#9094a0', grass:'#cdd6c5', accent:'#5a6b8a' },
  neo:        { sky:'#1a1b2a', road:'#2a2f3d', grass:'#33384a', accent:'#ff3ea5' },
  dunes:      { sky:'#fbe7c1', road:'#c7a06c', grass:'#e0c280', accent:'#c46a18' },
  holm:       { sky:'#dde2cd', road:'#9c9f87', grass:'#b9c19a', accent:'#3d6b3a' },
};

// Helper: build a row of buildings along a row Y; auto-spaces them.
function layoutRow(items, rowY, rowH, padding = 80) {
  return layoutRange(items, padding, W - padding, rowY, rowH);
}
// Place items between absolute x positions [xStart, xEnd] on the canvas.
// Used to split the south building row into two halves around the T stem.
function layoutRange(items, xStart, xEnd, rowY, rowH) {
  const totalW = items.reduce((s, it) => s + (it.w || 150), 0);
  const gaps = items.length - 1;
  const usable = Math.max(0, xEnd - xStart);
  const gapW = items.length > 1
    ? Math.max(8, (usable - totalW) / Math.max(1, gaps))
    : 0;
  let x = items.length > 1 ? xStart : xStart + (usable - totalW) / 2;
  return items.map(it => {
    const w = it.w || 150;
    const b = { id: it.id || it.type, label: it.label, type: it.type, color: it.color, x, y: rowY, w, h: rowH, style: it.style || 'flat' };
    x += w + gapW;
    return b;
  });
}

const CITIES = {
  stickville: {
    id: 'stickville',
    name: 'Stickville',
    biome: 'Hometown · sleepy suburbia',
    palette: PAL.stickville,
    spawn: { x: 200, y: 250 },
    buildings: [
      ...layoutRow([
        { type:'mcsticks',  label:"McStick's",         color:'#d23a2c', w:140, style:'fastfood' },
        { type:'newlines',  label:'New Lines Inc',     color:'#3a3a48', w:160, style:'office' },
        { type:'uos',       label:'U of Stickville',   color:'#a85a2c', w:170, style:'classical' },
        { type:'gym',       label:'Easy Gym',          color:'#c4881c', w:140, style:'industrial' },
        { type:'liquor',    label:'Liquor Store',      color:'#8a2c5a', w:130, style:'shop' },
      ], NORTH_BUILDINGS_Y, NORTH_BUILDINGS_H),
      ...layoutRange([
        { type:'club',      label:'The Twig Club',     color:'#7a2cd2', w:100, style:'shop' },
        { type:'bank',      label:'Stick Bank',        color:'#2563a8', w:110, style:'classical' },
        { type:'store',     label:'Convenience Store', color:'#2f8a3e', w:110, style:'shop' },
      ], 80, SOUTH_GAP_LEFT, SOUTH_BUILDINGS_Y, SOUTH_BUILDINGS_H),
      ...layoutRange([
        { type:'pawn',      label:'Pawn Shop',         color:'#7a5a3a', w:130, style:'shop' },
        { type:'cityhall',  label:'City Hall',         color:'#b48a32', w:140, style:'classical' },
      ], SOUTH_GAP_RIGHT, W - 80, SOUTH_BUILDINGS_Y, SOUTH_BUILDINGS_H),
    ],
  },
  port: {
    id: 'port',
    name: 'Port Sticksmouth',
    biome: 'Coastal harbor · seagulls and seafood',
    palette: PAL.port,
    spawn: { x: 200, y: 250 },
    buildings: [
      ...layoutRow([
        { type:'docks',     label:'Fish Docks',           color:'#2563a8', w:150, style:'industrial' },
        { type:'lumber',    label:'Lumber Yard',          color:'#7a5a3a', w:150, style:'industrial' },
        { type:'exchange',  label:'Commodities Exchange', color:'#1c4d6b', w:180, style:'classical' },
        { type:'lighthouse',label:'Lighthouse',           color:'#d23a2c', w:110, style:'lighthouse' },
        { type:'tavern',    label:"Sailor's Tavern",      color:'#7a2cd2', w:130, style:'shop' },
      ], NORTH_BUILDINGS_Y, NORTH_BUILDINGS_H),
      ...layoutRange([
        { type:'bank',      label:'Maritime Bank',  color:'#2563a8', w:110, style:'classical' },
        { type:'pawn',      label:'Dockside Pawn',  color:'#7a5a3a', w:100, style:'shop' },
        { type:'gym',       label:'Anchor Gym',     color:'#c4881c', w:100, style:'industrial' },
      ], 80, SOUTH_GAP_LEFT, SOUTH_BUILDINGS_Y, SOUTH_BUILDINGS_H),
      ...layoutRange([
        { type:'club',      label:"Crow's Nest",    color:'#7a2cd2', w:130, style:'shop' },
        { type:'cityhall',  label:'Harbor Hall',    color:'#b48a32', w:140, style:'classical' },
      ], SOUTH_GAP_RIGHT, W - 80, SOUTH_BUILDINGS_Y, SOUTH_BUILDINGS_H),
    ],
  },
  mount: {
    id: 'mount',
    name: 'Mount Stickton',
    biome: 'Alpine mining village · cold and quiet',
    palette: PAL.mount,
    spawn: { x: 200, y: 250 },
    buildings: [
      ...layoutRow([
        { type:'mine',     label:'The Big Mine',     color:'#5a6b8a', w:160, style:'industrial' },
        { type:'gemshop',  label:'Gem Cutter',       color:'#7a2cd2', w:140, style:'shop' },
        { type:'shrine',   label:'Mountain Shrine',  color:'#3d6b3a', w:160, style:'shrine' },
        { type:'lodge',    label:'Climbers Lodge',   color:'#a85a2c', w:150, style:'shop' },
        { type:'liquor',   label:'Hot Toddy',        color:'#8a2c5a', w:130, style:'shop' },
      ], NORTH_BUILDINGS_Y, NORTH_BUILDINGS_H),
      ...layoutRange([
        { type:'gym',      label:'Iron Peak Gym',    color:'#c4881c', w:100, style:'industrial' },
        { type:'bank',     label:'Summit Bank',      color:'#2563a8', w:110, style:'classical' },
        { type:'pawn',     label:'Old Trapper Pawn', color:'#7a5a3a', w:100, style:'shop' },
      ], 80, SOUTH_GAP_LEFT, SOUTH_BUILDINGS_Y, SOUTH_BUILDINGS_H),
      ...layoutRange([
        { type:'store',    label:'Mountain Mart',    color:'#2f8a3e', w:130, style:'shop' },
        { type:'cityhall', label:'Town Hall',        color:'#b48a32', w:140, style:'classical' },
      ], SOUTH_GAP_RIGHT, W - 80, SOUTH_BUILDINGS_Y, SOUTH_BUILDINGS_H),
    ],
  },
  neo: {
    id: 'neo',
    name: 'Neo Stickyo',
    biome: 'Neon megacity · arcades and tech towers',
    palette: PAL.neo,
    spawn: { x: 200, y: 250 },
    buildings: [
      ...layoutRow([
        { type:'tech',     label:'Stickatron Labs',     color:'#ff3ea5', w:160, style:'tower' },
        { type:'arcade',   label:'Pixel Palace Arcade', color:'#3a8aff', w:160, style:'shop' },
        { type:'noodle',   label:'Neon Noodle',         color:'#c4881c', w:130, style:'shop' },
        { type:'dojo',     label:'Cyber Dojo',          color:'#d23a2c', w:150, style:'classical' },
        { type:'club',     label:'Vapor Club',          color:'#7a2cd2', w:130, style:'shop' },
      ], NORTH_BUILDINGS_Y, NORTH_BUILDINGS_H),
      ...layoutRange([
        { type:'bank',     label:'MegaBank Tower',  color:'#2563a8', w:110, style:'tower' },
        { type:'pawn',     label:'Chip Pawn',       color:'#7a5a3a', w:100, style:'shop' },
        { type:'store',    label:'Konbini',         color:'#2f8a3e', w:100, style:'shop' },
      ], 80, SOUTH_GAP_LEFT, SOUTH_BUILDINGS_Y, SOUTH_BUILDINGS_H),
      ...layoutRange([
        { type:'gym',      label:'Cyber Gains',     color:'#c4881c', w:130, style:'industrial' },
        { type:'cityhall', label:'Sticky Diet HQ',  color:'#b48a32', w:140, style:'classical' },
      ], SOUTH_GAP_RIGHT, W - 80, SOUTH_BUILDINGS_Y, SOUTH_BUILDINGS_H),
    ],
  },
  dunes: {
    id: 'dunes',
    name: 'Sandstick Dunes',
    biome: 'Desert oasis · casinos and lost ruins',
    palette: PAL.dunes,
    spawn: { x: 200, y: 250 },
    buildings: [
      ...layoutRow([
        { type:'dig',      label:'Archaeology Dig', color:'#a85a2c', w:160, style:'industrial' },
        { type:'casino',   label:'Mirage Casino',   color:'#c4881c', w:170, style:'classical' },
        { type:'racetrack',label:'Camel Racetrack', color:'#7a5a3a', w:150, style:'industrial' },
        { type:'spice',    label:'Spice Bazaar',    color:'#d23a2c', w:140, style:'shop' },
        { type:'liquor',   label:'Oasis Spirits',   color:'#8a2c5a', w:130, style:'shop' },
      ], NORTH_BUILDINGS_Y, NORTH_BUILDINGS_H),
      ...layoutRange([
        { type:'gym',      label:'Sand Pit Gym',    color:'#c4881c', w:100, style:'industrial' },
        { type:'bank',     label:'Oasis Bank',      color:'#2563a8', w:110, style:'classical' },
        { type:'pawn',     label:'Bone Pawn',       color:'#7a5a3a', w:100, style:'shop' },
      ], 80, SOUTH_GAP_LEFT, SOUTH_BUILDINGS_Y, SOUTH_BUILDINGS_H),
      ...layoutRange([
        { type:'store',    label:'Caravan Stop',    color:'#2f8a3e', w:130, style:'shop' },
        { type:'cityhall', label:'Sultan Hall',     color:'#b48a32', w:140, style:'classical' },
      ], SOUTH_GAP_RIGHT, W - 80, SOUTH_BUILDINGS_Y, SOUTH_BUILDINGS_H),
    ],
  },
  holm: {
    id: 'holm',
    name: 'Stickholm',
    biome: 'Old-world capital · libraries and parliament',
    palette: PAL.holm,
    spawn: { x: 200, y: 250 },
    buildings: [
      ...layoutRow([
        { type:'library',   label:'Royal Library',    color:'#3d6b3a', w:160, style:'classical' },
        { type:'parliament',label:'Parliament',       color:'#b48a32', w:170, style:'classical' },
        { type:'museum',    label:'Museum',           color:'#7a5a3a', w:150, style:'classical' },
        { type:'cafe',      label:'Cafe Søren',       color:'#a85a2c', w:130, style:'shop' },
        { type:'liquor',    label:'Skol Spirits',     color:'#8a2c5a', w:130, style:'shop' },
      ], NORTH_BUILDINGS_Y, NORTH_BUILDINGS_H),
      ...layoutRange([
        { type:'uos',       label:'Stickholm Univ.',  color:'#a85a2c', w:110, style:'classical' },
        { type:'bank',      label:'Royal Bank',       color:'#2563a8', w:110, style:'classical' },
        { type:'pawn',      label:'Antiques Pawn',    color:'#7a5a3a', w:100, style:'shop' },
      ], 80, SOUTH_GAP_LEFT, SOUTH_BUILDINGS_Y, SOUTH_BUILDINGS_H),
      ...layoutRange([
        { type:'gym',       label:'Viking Gym',       color:'#c4881c', w:130, style:'industrial' },
        { type:'cityhall',  label:'City Hall',        color:'#b48a32', w:140, style:'classical' },
      ], SOUTH_GAP_RIGHT, W - 80, SOUTH_BUILDINGS_Y, SOUTH_BUILDINGS_H),
    ],
  },
};

// Garage and home/bus icons drawn separately (landmarks on the road shoulders)
const ROAD_LANDMARKS = {
  busstop: { type: 'busstop', label: 'Bus Stop',   x: 30,     y: ROAD_Y + ROAD_H + 4, w: 56, h: 30 },
  home:    { type: 'home',    label: 'Your Place', x: W - 86, y: ROAD_Y + ROAD_H + 4, w: 56, h: 30 },
  // Garage sits at the south end of the T stem, just past the right curb of
  // the vertical road on the bottom ground strip.
  garage:  { type: 'garage',  label: 'Garage',     x: VROAD_X + (VROAD_W - 56) / 2, y: H - 16, w: 56, h: 30 },
};
function getLandmarks() {
  return [ROAD_LANDMARKS.busstop, ROAD_LANDMARKS.home, ROAD_LANDMARKS.garage];
}

const BUS_FARES = {
  stickville: 25, port: 35, mount: 50, neo: 60, dunes: 75, holm: 90,
};

/* ============================================================
   5. QUEST DATA
   ============================================================ */

// Mayor questline — same 6 stages per city, with city-specific flavor
const MAYOR_STAGES = [
  { key: 'register',  label: 'Register your candidacy at City Hall', cost: 100 },
  { key: 'rep25',     label: 'Build local reputation to 25' },
  { key: 'donate',    label: 'Donate $2,500 to local causes', cost: 2500 },
  { key: 'rep60',     label: 'Build local reputation to 60' },
  { key: 'debate',    label: 'Win the public debate (Charm 8 + Int 8)' },
  { key: 'election',  label: 'Win the election on voting day' },
];

const ARTIFACT_NAMES = {
  stickville: 'The First Pencil',
  port:       'The Coral Compass',
  mount:      'The Frostbound Locket',
  neo:        'The Neon Microchip',
  dunes:      'The Sun Disc of Sand',
  holm:       'The Royal Quill',
};

// Local side quests per city (lightweight)
const LOCAL_QUESTS = {
  stickville: {
    id: 'q_burgerrun', name: 'McStick\'s Big Order',
    where: 'Stickville · McStick\'s',
    steps: [
      'Get promoted to fry cook (job level 2)',
      'Save $1,000 in the bank',
      'Beat a street thug to defend the cash',
    ],
  },
  port: {
    id: 'q_tides', name: 'Tides of Fortune',
    where: 'Port Sticksmouth · Exchange',
    steps: [
      'Buy 10 fish at the docks',
      'Sell fish at exchange when price > $30 each',
      'Make $500 profit on a single trade',
    ],
  },
  mount: {
    id: 'q_climb', name: 'The Long Climb',
    where: 'Mount Stickton · Shrine',
    steps: [
      'Reach Strength 6',
      'Donate a gem at the shrine',
      'Survive the snowstorm fight',
    ],
  },
  neo: {
    id: 'q_glitch', name: 'Glitch in the Grid',
    where: 'Neo Stickyo · Stickatron Labs',
    steps: [
      'Reach Intelligence 6',
      'Win 3 arcade rounds',
      'Hack the rooftop terminal (Int 9)',
    ],
  },
  dunes: {
    id: 'q_relic', name: 'The Buried Disc',
    where: 'Sandstick Dunes · Dig site',
    steps: [
      'Reach Strength 4 and Intelligence 4',
      'Excavate at the dig 5 times',
      'Decode the tablet at the bazaar',
    ],
  },
  holm: {
    id: 'q_scholar', name: 'The Royal Scholar',
    where: 'Stickholm · Library',
    steps: [
      'Pass 5 university classes',
      'Read 3 ancient tomes',
      'Present your thesis at parliament (Int 10)',
    ],
  },
};

/* ============================================================
   6. INPUT
   ============================================================ */

const Input = {
  keys: {}, just: {},
  init() {
    addEventListener('keydown', e => {
      // Avoid stealing typing in inputs/textareas
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      if (!this.keys[e.code]) this.just[e.code] = true;
      this.keys[e.code] = true;
      // Useful shortcuts shouldn't scroll the page
      if (['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Tab'].includes(e.code)) {
        e.preventDefault();
      }
    });
    addEventListener('keyup', e => { this.keys[e.code] = false; });
    addEventListener('blur', () => { this.keys = {}; });
  },
  endFrame() { this.just = {}; },
  down(c) { return !!this.keys[c]; },
  pressed(c) { return !!this.just[c]; },
};

/* ============================================================
   7. RENDERING
   ============================================================ */

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

function drawCity() {
  const city = CITIES[state.cityId];
  const p = city.palette;

  // Sky / background panel
  ctx.fillStyle = p.sky;
  ctx.fillRect(0, 0, W, H);

  // Far skyline silhouette behind north buildings
  drawSkyline(p);

  // Ground strips outside building rows (top, bottom)
  ctx.fillStyle = p.grass;
  ctx.fillRect(0, 0, W, NORTH_BUILDINGS_Y);   // top sky strip already covered
  ctx.fillRect(0, SOUTH_GROUND_Y, W, SOUTH_GROUND_H);

  // Per-biome flavor under buildings (water, dunes, snow etc.)
  drawCityFlavor(city, p);

  // North sidewalk
  drawSidewalk(NORTH_SIDEWALK_Y, NORTH_SIDEWALK_H);
  // South sidewalk
  drawSidewalk(SOUTH_SIDEWALK_Y, SOUTH_SIDEWALK_H);

  // Road
  ctx.fillStyle = p.road;
  ctx.fillRect(0, ROAD_Y, W, ROAD_H);
  // road dashes (center yellow)
  ctx.strokeStyle = '#f3d24a';
  ctx.setLineDash([22, 18]);
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(0, ROAD_Y + ROAD_H / 2);
  ctx.lineTo(W, ROAD_Y + ROAD_H / 2);
  ctx.stroke();
  ctx.setLineDash([]);
  // road edges (white solid). Top edge is continuous; bottom edge breaks for the
  // T-stem entry so cars can flow into the vertical road.
  ctx.strokeStyle = '#f3eedc';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, ROAD_Y + 4); ctx.lineTo(W, ROAD_Y + 4);
  ctx.moveTo(0, ROAD_Y + ROAD_H - 4); ctx.lineTo(VROAD_X, ROAD_Y + ROAD_H - 4);
  ctx.moveTo(VROAD_X + VROAD_W, ROAD_Y + ROAD_H - 4); ctx.lineTo(W, ROAD_Y + ROAD_H - 4);
  ctx.stroke();

  // Curbs (thin shadow under sidewalks where they meet road).
  // The south curb skips the T-junction so the vertical road flows through cleanly.
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.fillRect(0, ROAD_Y - 2, W, 2);
  ctx.fillRect(0, ROAD_Y + ROAD_H, VROAD_X, 2);
  ctx.fillRect(VROAD_X + VROAD_W, ROAD_Y + ROAD_H, W - (VROAD_X + VROAD_W), 2);

  // -- T-stem: vertical road dropping south from the horizontal road --
  // Vertical sidewalks flanking the stem (cover ground behind them)
  ctx.fillStyle = '#cfc8b3';
  ctx.fillRect(VSIDE_LEFT_X, VROAD_Y, VSIDE_W, VROAD_H);
  ctx.fillRect(VSIDE_RIGHT_X, VROAD_Y, VSIDE_W, VROAD_H);
  // Sidewalk seam pattern (vertical tile lines)
  ctx.strokeStyle = 'rgba(0,0,0,0.10)';
  ctx.lineWidth = 1;
  for (let yy = VROAD_Y + 16; yy < VROAD_Y + VROAD_H; yy += 22) {
    ctx.beginPath();
    ctx.moveTo(VSIDE_LEFT_X, yy); ctx.lineTo(VSIDE_LEFT_X + VSIDE_W, yy);
    ctx.moveTo(VSIDE_RIGHT_X, yy); ctx.lineTo(VSIDE_RIGHT_X + VSIDE_W, yy);
    ctx.stroke();
  }
  // The vertical road itself
  ctx.fillStyle = p.road;
  ctx.fillRect(VROAD_X, VROAD_Y, VROAD_W, VROAD_H);
  // Yellow dashed centerline (vertical)
  ctx.strokeStyle = '#f3d24a';
  ctx.setLineDash([22, 18]);
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(VROAD_X + VROAD_W / 2, VROAD_Y);
  ctx.lineTo(VROAD_X + VROAD_W / 2, VROAD_Y + VROAD_H);
  ctx.stroke();
  ctx.setLineDash([]);
  // White edge lines flanking the vertical road
  ctx.strokeStyle = '#f3eedc';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(VROAD_X + 4, VROAD_Y);     ctx.lineTo(VROAD_X + 4, VROAD_Y + VROAD_H);
  ctx.moveTo(VROAD_X + VROAD_W - 4, VROAD_Y); ctx.lineTo(VROAD_X + VROAD_W - 4, VROAD_Y + VROAD_H);
  ctx.stroke();
  // Vertical-road curb shadows on either side
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.fillRect(VROAD_X - 2, VROAD_Y, 2, VROAD_H);
  ctx.fillRect(VROAD_X + VROAD_W, VROAD_Y, 2, VROAD_H);
  // Re-paint the horizontal road over the T junction so the vertical
  // centerline doesn't bleed up across the crossbar.
  ctx.fillStyle = p.road;
  ctx.fillRect(VROAD_X, ROAD_Y, VROAD_W, ROAD_H);
  // Restore the horizontal yellow dashes across the junction band
  ctx.strokeStyle = '#f3d24a';
  ctx.setLineDash([22, 18]);
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(VROAD_X, ROAD_Y + ROAD_H / 2);
  ctx.lineTo(VROAD_X + VROAD_W, ROAD_Y + ROAD_H / 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // -- Crosswalks at the T-junction (zebra stripes) --
  drawCrosswalks();
  ctx.setLineDash([]);

  // Buildings (north row first, then south)
  for (const b of city.buildings) drawBuilding(b);

  // Paved path strip along the entrance side of each building row
  ctx.fillStyle = 'rgba(180,170,145,0.7)';
  ctx.fillRect(0, NORTH_BUILDINGS_Y + NORTH_BUILDINGS_H, W, 10);
  ctx.fillRect(0, SOUTH_BUILDINGS_Y - 10, W, 10);
  ctx.strokeStyle = 'rgba(0,0,0,0.15)'; ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, NORTH_BUILDINGS_Y + NORTH_BUILDINGS_H + 5); ctx.lineTo(W, NORTH_BUILDINGS_Y + NORTH_BUILDINGS_H + 5);
  ctx.moveTo(0, SOUTH_BUILDINGS_Y - 5); ctx.lineTo(W, SOUTH_BUILDINGS_Y - 5);
  ctx.stroke();

  // Trees drawn after buildings so they're not clipped behind them
  drawCityTrees(city, p);

  // Road landmarks (bus stop, garage, home)
  for (const lm of getLandmarks()) drawLandmark(lm);

  // NPCs walking the sidewalks
  drawNPCs();
}

function drawSkyline(p) {
  // soft silhouette of distant buildings above the north row
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.10)';
  let x = 0;
  let seed = state.cityId.charCodeAt(0);
  while (x < W) {
    const w = 30 + ((seed * 13) % 40);
    const h = 18 + ((seed * 7) % 26);
    ctx.fillRect(x, NORTH_BUILDINGS_Y - h, w, h);
    x += w + 4;
    seed = (seed * 1103515245 + 12345) >>> 0;
  }
  ctx.restore();
}

function drawSidewalk(y, h) {
  // base
  ctx.fillStyle = '#cfc8b3';
  ctx.fillRect(0, y, W, h);
  // panel grout lines
  ctx.strokeStyle = 'rgba(0,0,0,0.18)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= W; x += 32) {
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + h); ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(0, y + h / 2); ctx.lineTo(W, y + h / 2);
  ctx.stroke();
}

// Three crosswalks ringing the T-junction: one across the horizontal road on
// each side of the T-stem, and one across the vertical road at the south end
// of the horizontal crossbar. Drawn as bright zebra stripes on top of the road.
function drawCrosswalks() {
  ctx.save();
  ctx.fillStyle = '#f3eedc';
  ctx.setLineDash([]);
  // Zebra stripe geometry
  const STRIPE_W = 7;     // stripe thickness (along the direction of traffic)
  const STRIPE_GAP = 6;
  const PAD = 4;          // inset from road edges so stripes don't touch curbs

  // 1. Horizontal road, WEST of the T-stem (vertical stripes — pedestrians
  //    walk N↔S here, so stripes are oriented across the road).
  {
    const cwX = VROAD_X - 28;     // crosswalk centered just west of the stem
    const cwW = 22;
    const yTop = ROAD_Y + PAD;
    const yH = ROAD_H - PAD * 2;
    let y = yTop;
    while (y < yTop + yH) {
      ctx.fillRect(cwX, y, cwW, STRIPE_W);
      y += STRIPE_W + STRIPE_GAP;
    }
  }

  // 2. Horizontal road, EAST of the T-stem.
  {
    const cwX = VROAD_X + VROAD_W + 6;
    const cwW = 22;
    const yTop = ROAD_Y + PAD;
    const yH = ROAD_H - PAD * 2;
    let y = yTop;
    while (y < yTop + yH) {
      ctx.fillRect(cwX, y, cwW, STRIPE_W);
      y += STRIPE_W + STRIPE_GAP;
    }
  }

  // 3. Vertical road, just south of the T-junction (pedestrians walk E↔W
  //    across the stem along the south sidewalk — stripes run horizontally).
  {
    const cwY = SOUTH_SIDEWALK_Y + SOUTH_SIDEWALK_H / 2 - 11;
    const cwH = 22;
    const xLeft = VROAD_X + PAD;
    const xW = VROAD_W - PAD * 2;
    let x = xLeft;
    while (x < xLeft + xW) {
      ctx.fillRect(x, cwY, STRIPE_W, cwH);
      x += STRIPE_W + STRIPE_GAP;
    }
  }
  ctx.restore();
}

function drawBuilding(b) {
  const isNorth = b.y < ROAD_Y;
  // ground shadow at the BASE of the building (always toward the road)
  ctx.fillStyle = 'rgba(22,21,19,0.22)';
  if (isNorth) ctx.fillRect(b.x + 6, b.y + b.h, b.w, 6);
  else         ctx.fillRect(b.x + 6, b.y - 6,    b.w, 6);

  switch (b.style) {
    case 'fastfood':   return drawFastFood(b);
    case 'office':     return drawOffice(b);
    case 'classical':  return drawClassical(b);
    case 'industrial': return drawIndustrial(b);
    case 'shop':       return drawShop(b);
    case 'lighthouse': return drawLighthouse(b);
    case 'tower':      return drawTower(b);
    case 'shrine':     return drawShrine(b);
    default:           return drawShop(b);
  }
}

// Helper: stroke + fill a rect with the dark outline
function rect(x, y, w, h, fill, stroke = '#161513', lw = 2.5) {
  ctx.fillStyle = fill; ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = stroke; ctx.lineWidth = lw;
  ctx.strokeRect(x, y, w, h);
}

// Helper: draw label sign band on the building face
function buildingSign(b, y, h = 18) {
  const signX = b.x + 8, signW = b.w - 16;
  ctx.fillStyle = '#f3eedc';
  ctx.fillRect(signX, y, signW, h);
  ctx.strokeStyle = '#161513'; ctx.lineWidth = 2;
  ctx.strokeRect(signX, y, signW, h);
  ctx.fillStyle = '#161513';
  ctx.font = 'bold 11px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // clip text to sign box
  ctx.save();
  ctx.beginPath();
  ctx.rect(signX + 2, y, signW - 4, h);
  ctx.clip();
  ctx.fillText(b.label, b.x + b.w / 2, y + h / 2);
  ctx.restore();
}

// Helper: door at base of building
function drawDoor(b, color = '#2c2925') {
  const dw = 30, dh = 40;
  const dx = b.x + b.w / 2 - dw / 2;
  const dy = b.y + b.h - dh;
  rect(dx, dy, dw, dh, color, '#161513', 2);
  // knob
  ctx.fillStyle = '#f3d24a';
  ctx.beginPath(); ctx.arc(dx + dw - 6, dy + dh / 2, 2, 0, Math.PI * 2); ctx.fill();
  // step
  ctx.fillStyle = '#9c917a';
  ctx.fillRect(dx - 6, b.y + b.h, dw + 12, 4);
}

function drawWindowsGrid(b, top, rows, cols) {
  const padX = 14, padY = 4;
  const usableW = b.w - padX * 2;
  const usableH = b.h - top - 50; // leave room for door
  const gw = usableW / cols, gh = usableH / rows;
  const wW = Math.max(10, gw - 8), wH = Math.max(8, gh - 8);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = b.x + padX + c * gw + (gw - wW) / 2;
      const y = b.y + top + padY + r * gh + (gh - wH) / 2;
      rect(x, y, wW, wH, '#cfe6f0', '#161513', 1.5);
      // mullion
      ctx.strokeStyle = 'rgba(0,0,0,0.4)'; ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x + wW/2, y); ctx.lineTo(x + wW/2, y + wH);
      ctx.moveTo(x, y + wH/2); ctx.lineTo(x + wW, y + wH/2);
      ctx.stroke();
    }
  }
}

// === Building style implementations ===

function drawFastFood(b) {
  // body
  rect(b.x, b.y + 14, b.w, b.h - 14, b.color);
  // peaked roof (red & yellow stripes)
  ctx.fillStyle = '#f3d24a';
  ctx.beginPath();
  ctx.moveTo(b.x - 6, b.y + 16);
  ctx.lineTo(b.x + b.w / 2, b.y - 8);
  ctx.lineTo(b.x + b.w + 6, b.y + 16);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#161513'; ctx.lineWidth = 2.5; ctx.stroke();
  // arches sign
  buildingSign(b, b.y + 22, 18);
  // arch logo above sign
  ctx.fillStyle = '#f3d24a';
  ctx.beginPath();
  ctx.arc(b.x + b.w / 2 - 8, b.y + 8, 6, Math.PI, 0);
  ctx.arc(b.x + b.w / 2 + 8, b.y + 8, 6, Math.PI, 0);
  ctx.fill();
  // big front windows
  rect(b.x + 12, b.y + 50, b.w - 24, 30, '#cfe6f0', '#161513', 2);
  // mullion
  ctx.strokeStyle = '#161513'; ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(b.x + b.w / 2, b.y + 50); ctx.lineTo(b.x + b.w / 2, b.y + 80);
  ctx.stroke();
  drawDoor(b);
  // awning stripes
  ctx.fillStyle = '#d23a2c';
  ctx.fillRect(b.x + 8, b.y + 84, b.w - 16, 8);
  ctx.strokeRect(b.x + 8, b.y + 84, b.w - 16, 8);
}

function drawOffice(b) {
  // monolithic block with grid windows
  rect(b.x, b.y, b.w, b.h, b.color);
  // top cornice
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(b.x, b.y, b.w, 10);
  // sign
  buildingSign(b, b.y + 14);
  // grid windows
  drawWindowsGrid(b, 36, 3, 4);
  drawDoor(b, '#1a1a22');
  // entrance overhang
  ctx.fillStyle = '#161513';
  ctx.fillRect(b.x + b.w/2 - 26, b.y + b.h - 46, 52, 4);
}

function drawClassical(b) {
  // base
  rect(b.x, b.y + 26, b.w, b.h - 26, b.color);
  // pediment (triangle roof)
  ctx.fillStyle = '#f3eedc';
  ctx.beginPath();
  ctx.moveTo(b.x - 6, b.y + 28);
  ctx.lineTo(b.x + b.w / 2, b.y);
  ctx.lineTo(b.x + b.w + 6, b.y + 28);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#161513'; ctx.lineWidth = 2.5; ctx.stroke();
  // entablature
  ctx.fillStyle = '#f3eedc';
  ctx.fillRect(b.x - 4, b.y + 28, b.w + 8, 8);
  ctx.strokeRect(b.x - 4, b.y + 28, b.w + 8, 8);
  // columns
  const colCount = 4;
  const colW = 10;
  const inset = 14;
  for (let i = 0; i < colCount; i++) {
    const cx = b.x + inset + i * ((b.w - inset * 2 - colW) / (colCount - 1));
    ctx.fillStyle = '#f3eedc';
    ctx.fillRect(cx, b.y + 36, colW, b.h - 70);
    ctx.strokeRect(cx, b.y + 36, colW, b.h - 70);
  }
  // sign engraved
  ctx.fillStyle = '#161513';
  ctx.font = 'bold 11px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(b.label, b.x + b.w/2, b.y + 32);
  // big door (centered, no shutters between cols)
  drawDoor(b);
  // steps
  ctx.fillStyle = '#9c917a';
  ctx.fillRect(b.x + 10, b.y + b.h - 6, b.w - 20, 6);
  ctx.fillRect(b.x + 4,  b.y + b.h - 2, b.w - 8,  4);
  ctx.strokeStyle = '#161513'; ctx.lineWidth = 1;
  ctx.strokeRect(b.x + 10, b.y + b.h - 6, b.w - 20, 6);
}

function drawIndustrial(b) {
  // sawtooth roof
  rect(b.x, b.y + 18, b.w, b.h - 18, b.color);
  ctx.fillStyle = '#3a3a48';
  const teeth = Math.max(3, Math.floor(b.w / 28));
  const tw = b.w / teeth;
  ctx.beginPath();
  ctx.moveTo(b.x, b.y + 18);
  for (let i = 0; i < teeth; i++) {
    const sx = b.x + i * tw;
    ctx.lineTo(sx, b.y + 4);
    ctx.lineTo(sx + tw, b.y + 18);
  }
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#161513'; ctx.lineWidth = 2; ctx.stroke();
  // big factory sign
  buildingSign(b, b.y + 26);
  // sliding garage-style windows
  ctx.fillStyle = '#cfe6f0';
  for (let i = 0; i < 3; i++) {
    const wW = (b.w - 36) / 3;
    rect(b.x + 12 + i * (wW + 6), b.y + 56, wW - 6, 22, '#cfe6f0', '#161513', 1.5);
  }
  // big roller door
  rect(b.x + b.w/2 - 22, b.y + b.h - 44, 44, 44, '#3a3a48');
  for (let i = 0; i < 5; i++) {
    ctx.strokeStyle = '#161513'; ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(b.x + b.w/2 - 22, b.y + b.h - 44 + i * 9);
    ctx.lineTo(b.x + b.w/2 + 22, b.y + b.h - 44 + i * 9);
    ctx.stroke();
  }
  // smokestack
  ctx.fillStyle = '#7a5a3a';
  ctx.fillRect(b.x + b.w - 22, b.y - 18, 12, 22);
  ctx.strokeStyle = '#161513'; ctx.lineWidth = 2;
  ctx.strokeRect(b.x + b.w - 22, b.y - 18, 12, 22);
}

function drawShop(b) {
  // body
  rect(b.x, b.y + 16, b.w, b.h - 16, b.color);
  // flat awning (striped)
  const stripes = 6;
  const sw = (b.w + 10) / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#f3eedc' : b.color;
    ctx.beginPath();
    ctx.moveTo(b.x - 4 + i * sw, b.y + 36);
    ctx.lineTo(b.x - 4 + (i + 1) * sw, b.y + 36);
    ctx.lineTo(b.x - 4 + (i + 1) * sw - 6, b.y + 50);
    ctx.lineTo(b.x - 4 + i * sw - 6, b.y + 50);
    ctx.closePath();
    ctx.fill();
  }
  ctx.strokeStyle = '#161513'; ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(b.x - 4, b.y + 36); ctx.lineTo(b.x + b.w + 6, b.y + 36);
  ctx.moveTo(b.x - 10, b.y + 50); ctx.lineTo(b.x + b.w, b.y + 50);
  ctx.stroke();
  // sign band above awning
  buildingSign(b, b.y + 18);
  // shop window
  rect(b.x + 12, b.y + 56, b.w - 24, 38, '#cfe6f0', '#161513', 2);
  // window cross
  ctx.strokeStyle = '#161513'; ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(b.x + b.w/2, b.y + 56); ctx.lineTo(b.x + b.w/2, b.y + 94);
  ctx.moveTo(b.x + 12, b.y + 75); ctx.lineTo(b.x + b.w - 12, b.y + 75);
  ctx.stroke();
  // tiny merchandise dots
  ctx.fillStyle = '#161513';
  ctx.beginPath(); ctx.arc(b.x + 24, b.y + 70, 2, 0, Math.PI*2); ctx.fill();
  ctx.beginPath(); ctx.arc(b.x + b.w - 24, b.y + 86, 2, 0, Math.PI*2); ctx.fill();
  drawDoor(b);
}

function drawLighthouse(b) {
  // tapered tower
  const cx = b.x + b.w / 2;
  ctx.fillStyle = '#f3eedc';
  ctx.beginPath();
  ctx.moveTo(b.x + 18, b.y + b.h);
  ctx.lineTo(cx - 14, b.y + 28);
  ctx.lineTo(cx + 14, b.y + 28);
  ctx.lineTo(b.x + b.w - 18, b.y + b.h);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#161513'; ctx.lineWidth = 2.5; ctx.stroke();
  // red stripes
  ctx.fillStyle = '#d23a2c';
  for (let i = 0; i < 3; i++) {
    const ty = b.y + 50 + i * 30;
    ctx.beginPath();
    const t = (ty - (b.y + 28)) / (b.h - 28);
    const lw = 14 + t * (b.w/2 - 32);
    ctx.fillRect(cx - lw, ty, lw * 2, 8);
  }
  // lamp room
  rect(cx - 16, b.y + 10, 32, 20, '#f3d24a');
  // light beams
  ctx.fillStyle = 'rgba(243,210,74,0.35)';
  ctx.beginPath();
  ctx.moveTo(cx, b.y + 20);
  ctx.lineTo(cx - 60, b.y - 8);
  ctx.lineTo(cx + 60, b.y - 8);
  ctx.closePath();
  ctx.fill();
  // cap
  ctx.fillStyle = '#161513';
  ctx.beginPath();
  ctx.moveTo(cx - 18, b.y + 10);
  ctx.lineTo(cx, b.y - 6);
  ctx.lineTo(cx + 18, b.y + 10);
  ctx.closePath();
  ctx.fill();
  // door
  drawDoor(b, '#7a5a3a');
  // tiny sign at base
  buildingSign(b, b.y + b.h - 20, 16);
}

function drawTower(b) {
  // glass skyscraper with neon top
  rect(b.x + 6, b.y + 8, b.w - 12, b.h - 8, b.color);
  // glass facade strips
  for (let i = 0; i < 6; i++) {
    const yy = b.y + 22 + i * 18;
    rect(b.x + 14, yy, b.w - 28, 10, '#1a1b2a', '#3a3a48', 1);
    // window glints
    ctx.fillStyle = '#ff3ea5';
    for (let j = 0; j < 3; j++) {
      ctx.fillRect(b.x + 18 + j * ((b.w - 36) / 3), yy + 2, 6, 6);
    }
  }
  // antenna
  ctx.strokeStyle = '#161513'; ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(b.x + b.w / 2, b.y + 8); ctx.lineTo(b.x + b.w / 2, b.y - 18);
  ctx.stroke();
  ctx.fillStyle = '#ff3ea5';
  ctx.beginPath(); ctx.arc(b.x + b.w / 2, b.y - 20, 3, 0, Math.PI * 2); ctx.fill();
  // big neon sign at top
  buildingSign(b, b.y + 8, 14);
  drawDoor(b, '#1a1b2a');
}

function drawShrine(b) {
  // pagoda-ish
  rect(b.x + 12, b.y + 30, b.w - 24, b.h - 30, b.color);
  // upper roof
  ctx.fillStyle = '#3d6b3a';
  ctx.beginPath();
  ctx.moveTo(b.x - 6, b.y + 32);
  ctx.lineTo(b.x + 24, b.y + 8);
  ctx.lineTo(b.x + b.w - 24, b.y + 8);
  ctx.lineTo(b.x + b.w + 6, b.y + 32);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#161513'; ctx.lineWidth = 2.5; ctx.stroke();
  // mid roof
  ctx.fillStyle = '#3d6b3a';
  ctx.beginPath();
  const mr = b.y + 70;
  ctx.moveTo(b.x, mr);
  ctx.lineTo(b.x + 26, mr - 14);
  ctx.lineTo(b.x + b.w - 26, mr - 14);
  ctx.lineTo(b.x + b.w, mr);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // pillars
  rect(b.x + 22, b.y + 30, 6, b.h - 40, '#7a5a3a');
  rect(b.x + b.w - 28, b.y + 30, 6, b.h - 40, '#7a5a3a');
  // door / arch
  drawDoor(b, '#7a2cd2');
  // lantern on top
  ctx.fillStyle = '#d23a2c';
  ctx.fillRect(b.x + b.w / 2 - 5, b.y - 6, 10, 14);
  ctx.strokeStyle = '#161513'; ctx.lineWidth = 1.5;
  ctx.strokeRect(b.x + b.w / 2 - 5, b.y - 6, 10, 14);
  // sign
  buildingSign(b, b.y + 36, 16);
}

// === Landmarks (small road-side icons) ===

function drawLandmark(lm) {
  if (lm.type === 'busstop') return drawBusStop(lm);
  if (lm.type === 'home')    return drawHomeIcon(lm);
  if (lm.type === 'garage')  return drawGarageIcon(lm);
}

function drawBusStop(lm) {
  // pole + sign
  ctx.fillStyle = '#3a3a48';
  ctx.fillRect(lm.x + lm.w / 2 - 2, lm.y - 12, 4, 28);
  rect(lm.x, lm.y - 28, lm.w, 18, '#2563a8');
  ctx.fillStyle = '#f3eedc';
  ctx.font = 'bold 10px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('BUS', lm.x + lm.w / 2, lm.y - 19);
  // bench
  rect(lm.x, lm.y, lm.w, 8, '#7a5a3a');
  ctx.fillStyle = '#3a3a48';
  ctx.fillRect(lm.x + 2, lm.y + 8, 4, 8);
  ctx.fillRect(lm.x + lm.w - 6, lm.y + 8, 4, 8);
}

function drawHomeIcon(lm) {
  const tier = state.properties[state.cityId] || 0;
  // door body
  rect(lm.x, lm.y - 10, lm.w, 26, tier >= 3 ? '#b48a32' : tier >= 2 ? '#a85a2c' : tier >= 1 ? '#7a5a3a' : '#5a3a2c');
  // peaked roof
  ctx.fillStyle = '#161513';
  ctx.beginPath();
  ctx.moveTo(lm.x - 4, lm.y - 10);
  ctx.lineTo(lm.x + lm.w / 2, lm.y - 26);
  ctx.lineTo(lm.x + lm.w + 4, lm.y - 10);
  ctx.closePath();
  ctx.fill();
  // door
  rect(lm.x + lm.w/2 - 5, lm.y, 10, 16, '#2c2925', '#161513', 1.5);
  // tier stars
  ctx.fillStyle = '#f3d24a';
  ctx.font = 'bold 9px Helvetica';
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  ctx.fillText('★'.repeat(tier) || 'home', lm.x + lm.w/2, lm.y + 18);
}

function drawGarageIcon(lm) {
  rect(lm.x, lm.y - 14, lm.w, 30, '#3a3a48');
  // roller door lines
  ctx.strokeStyle = '#161513'; ctx.lineWidth = 1;
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.moveTo(lm.x, lm.y - 14 + i * 6);
    ctx.lineTo(lm.x + lm.w, lm.y - 14 + i * 6);
    ctx.stroke();
  }
  // sign
  ctx.fillStyle = '#f3d24a';
  ctx.fillRect(lm.x, lm.y - 24, lm.w, 10);
  ctx.strokeRect(lm.x, lm.y - 24, lm.w, 10);
  ctx.fillStyle = '#161513';
  ctx.font = 'bold 9px Helvetica';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('GARAGE', lm.x + lm.w / 2, lm.y - 19);
}

function drawCityFlavor(city, p) {
  ctx.save();
  if (city.id === 'stickville') {
    // grass strips on top and bottom
    ctx.fillStyle = '#b2c189';
    ctx.fillRect(0, 0, W, NORTH_BUILDINGS_Y);
    ctx.fillStyle = p.grass;
    ctx.fillRect(0, SOUTH_GROUND_Y, W, SOUTH_GROUND_H);
    // flowerbeds along sidewalk edges
    for (let x = 30; x < W; x += 60) {
      ctx.fillStyle = '#d23a2c';
      ctx.fillRect(x, SOUTH_GROUND_Y - 6, 4, 4);
      ctx.fillStyle = '#f3d24a';
      ctx.fillRect(x + 8, SOUTH_GROUND_Y - 6, 4, 4);
    }
  } else if (city.id === 'port') {
    // sky lighter blue
    ctx.fillStyle = '#cfe6f0';
    ctx.fillRect(0, 0, W, NORTH_BUILDINGS_Y);
    // water at the bottom (south of buildings)
    ctx.fillStyle = '#7fb6d6';
    ctx.fillRect(0, SOUTH_GROUND_Y, W, SOUTH_GROUND_H);
    // wave caps
    ctx.fillStyle = '#aed4e6';
    for (let i = 0; i < W; i += 18) {
      ctx.fillRect(i, SOUTH_GROUND_Y + 8 + (i / 18 % 2) * 6, 10, 3);
      ctx.fillRect(i, SOUTH_GROUND_Y + 24 + ((i + 9) / 18 % 2) * 4, 10, 3);
    }
    // crates on sidewalk corners
    drawCrate(20, SOUTH_GROUND_Y - 26);
    drawCrate(W - 50, SOUTH_GROUND_Y - 26);
    // seagull marks
    ctx.strokeStyle = '#161513'; ctx.lineWidth = 1.5;
    for (let i = 0; i < 3; i++) {
      const gx = 80 + i * 280, gy = 20 + i * 6;
      ctx.beginPath();
      ctx.moveTo(gx, gy); ctx.quadraticCurveTo(gx + 5, gy - 4, gx + 10, gy);
      ctx.quadraticCurveTo(gx + 15, gy - 4, gx + 20, gy);
      ctx.stroke();
    }
  } else if (city.id === 'mount') {
    // snowy ground
    ctx.fillStyle = '#e8edf2';
    ctx.fillRect(0, 0, W, NORTH_BUILDINGS_Y);
    ctx.fillRect(0, SOUTH_GROUND_Y, W, SOUTH_GROUND_H);
    // distant peaks
    ctx.fillStyle = '#9094a0';
    ctx.beginPath();
    ctx.moveTo(0, NORTH_BUILDINGS_Y);
    for (let x = 0; x <= W; x += 60) {
      ctx.lineTo(x + 30, NORTH_BUILDINGS_Y - 28);
      ctx.lineTo(x + 60, NORTH_BUILDINGS_Y);
    }
    ctx.closePath();
    ctx.fill();
    // snowcaps
    ctx.fillStyle = '#fff';
    for (let x = 0; x <= W; x += 60) {
      ctx.beginPath();
      ctx.moveTo(x + 22, NORTH_BUILDINGS_Y - 18);
      ctx.lineTo(x + 30, NORTH_BUILDINGS_Y - 28);
      ctx.lineTo(x + 38, NORTH_BUILDINGS_Y - 18);
      ctx.closePath();
      ctx.fill();
    }
  } else if (city.id === 'neo') {
    // gradient night sky
    const grad = ctx.createLinearGradient(0, 0, 0, NORTH_BUILDINGS_Y);
    grad.addColorStop(0, '#0c0c1a');
    grad.addColorStop(1, '#2a1c3a');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, NORTH_BUILDINGS_Y);
    // stars
    ctx.fillStyle = '#f3eedc';
    for (let i = 0; i < 60; i++) {
      ctx.fillRect((i * 97) % W, (i * 53) % NORTH_BUILDINGS_Y, 2, 2);
    }
    // ground glow
    ctx.fillStyle = '#1a1b2a';
    ctx.fillRect(0, SOUTH_GROUND_Y, W, SOUTH_GROUND_H);
    ctx.fillStyle = 'rgba(255,62,165,0.25)';
    ctx.fillRect(0, SOUTH_GROUND_Y, W, 6);
    // floating signs
    ctx.fillStyle = '#ff3ea5';
    ctx.fillRect(20, 30, 6, 22); ctx.fillRect(W - 26, 30, 6, 22);
    ctx.fillStyle = '#3a8aff';
    ctx.fillRect(60, 24, 4, 20); ctx.fillRect(W - 64, 24, 4, 20);
  } else if (city.id === 'dunes') {
    // sand
    ctx.fillStyle = '#fbe7c1';
    ctx.fillRect(0, 0, W, NORTH_BUILDINGS_Y);
    ctx.fillStyle = '#e0c280';
    ctx.fillRect(0, SOUTH_GROUND_Y, W, SOUTH_GROUND_H);
    // dunes
    ctx.fillStyle = '#d8b675';
    ctx.beginPath();
    ctx.moveTo(0, NORTH_BUILDINGS_Y);
    ctx.quadraticCurveTo(180, NORTH_BUILDINGS_Y - 20, 360, NORTH_BUILDINGS_Y);
    ctx.quadraticCurveTo(540, NORTH_BUILDINGS_Y - 26, 720, NORTH_BUILDINGS_Y);
    ctx.quadraticCurveTo(870, NORTH_BUILDINGS_Y - 14, W, NORTH_BUILDINGS_Y);
    ctx.lineTo(W, NORTH_BUILDINGS_Y); ctx.lineTo(0, NORTH_BUILDINGS_Y);
    ctx.fill();
    // sun
    ctx.fillStyle = '#f3d24a';
    ctx.beginPath(); ctx.arc(W - 80, 32, 18, 0, Math.PI * 2); ctx.fill();
    // cacti drawn in drawCityTrees after buildings
    // dune wave on bottom
    ctx.fillStyle = '#c79a5a';
    ctx.beginPath();
    ctx.moveTo(0, SOUTH_GROUND_Y);
    ctx.quadraticCurveTo(W/2, SOUTH_GROUND_Y - 14, W, SOUTH_GROUND_Y);
    ctx.lineTo(W, SOUTH_GROUND_Y + 6); ctx.lineTo(0, SOUTH_GROUND_Y + 6);
    ctx.fill();
  } else if (city.id === 'holm') {
    // grass + cobblestones
    ctx.fillStyle = '#cfd6b8';
    ctx.fillRect(0, 0, W, NORTH_BUILDINGS_Y);
    ctx.fillStyle = p.grass;
    ctx.fillRect(0, SOUTH_GROUND_Y, W, SOUTH_GROUND_H);
    // hedges
    ctx.fillStyle = '#7ea76e';
    ctx.fillRect(0, NORTH_BUILDINGS_Y - 12, W, 12);
    // tiny topiaries
    // trees drawn in drawCityTrees after buildings
    // banner across top
    ctx.fillStyle = '#3d6b3a';
    ctx.fillRect(W / 2 - 80, 20, 160, 14);
    ctx.fillStyle = '#f3eedc';
    ctx.font = 'bold 10px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('STICKHOLM', W / 2, 27);
  }
  ctx.restore();
}

// Trees drawn after buildings so foliage isn't painted over by building walls.
// Placed beside the building rows (just outside their left/right edges).
function drawCityTrees(city, p) {
  const northY = NORTH_BUILDINGS_Y + NORTH_BUILDINGS_H - 10; // just below north building bases
  const southY = SOUTH_BUILDINGS_Y + 10;                     // just above south building bases
  if (city.id === 'stickville' || city.id === 'holm') {
    drawTree(34, northY);
    drawTree(W - 34, northY);
    drawTree(34, southY);
    drawTree(W - 34, southY);
  } else if (city.id === 'mount') {
    drawPine(34, northY);
    drawPine(W - 34, northY);
    drawPine(34, southY);
    drawPine(W - 34, southY);
    drawPine(68, southY);
    drawPine(W - 68, southY);
  } else if (city.id === 'dunes') {
    drawCactus(34, northY);
    drawCactus(W - 34, northY);
    drawCactus(34, southY);
    drawCactus(W - 34, southY);
  }
}

function drawTree(x, y) {
  ctx.fillStyle = '#5a3a2c';
  ctx.fillRect(x - 3, y - 6, 6, 14);
  ctx.fillStyle = '#3d6b3a';
  ctx.beginPath(); ctx.arc(x, y - 14, 14, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#161513'; ctx.lineWidth = 2;
  ctx.stroke();
}
function drawPine(x, y) {
  ctx.fillStyle = '#5a3a2c';
  ctx.fillRect(x - 3, y - 4, 6, 12);
  ctx.fillStyle = '#345d4a';
  ctx.beginPath();
  ctx.moveTo(x, y - 26);
  ctx.lineTo(x - 12, y - 4);
  ctx.lineTo(x + 12, y - 4);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#161513'; ctx.lineWidth = 2; ctx.stroke();
}
function drawCactus(x, y) {
  ctx.fillStyle = '#3d6b3a';
  ctx.fillRect(x - 5, y - 22, 10, 26);
  ctx.fillRect(x - 12, y - 12, 7, 12);
  ctx.fillRect(x + 5, y - 18, 7, 14);
  ctx.strokeStyle = '#161513'; ctx.lineWidth = 1.5;
  ctx.strokeRect(x - 5, y - 22, 10, 26);
}
function drawCrate(x, y) {
  ctx.fillStyle = '#7a5a3a';
  ctx.fillRect(x, y, 22, 22);
  ctx.strokeStyle = '#161513'; ctx.lineWidth = 1.5;
  ctx.strokeRect(x, y, 22, 22);
  ctx.beginPath();
  ctx.moveTo(x, y); ctx.lineTo(x + 22, y + 22);
  ctx.moveTo(x + 22, y); ctx.lineTo(x, y + 22);
  ctx.stroke();
}

function drawStickFigure(x, y, opts = {}) {
  const c = opts.color || '#161513';
  const s = opts.scale || 1;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.lineCap = 'round';
  ctx.strokeStyle = c;
  ctx.fillStyle = opts.fill || 'transparent';
  ctx.lineWidth = 3;
  // head
  ctx.beginPath(); ctx.arc(0, -22, 8, 0, Math.PI * 2); ctx.stroke();
  // hat / accessory
  if (opts.hat) {
    ctx.fillStyle = opts.hat;
    ctx.fillRect(-10, -33, 20, 4);
    ctx.fillRect(-7, -39, 14, 6);
  }
  // body
  ctx.beginPath();
  ctx.moveTo(0, -14); ctx.lineTo(0, 6);
  // arms
  const armSwing = (opts.t || 0);
  ctx.moveTo(0, -8); ctx.lineTo(-8, 2 + armSwing);
  ctx.moveTo(0, -8); ctx.lineTo(8, 2 - armSwing);
  // legs
  ctx.moveTo(0, 6); ctx.lineTo(-6, 18 - armSwing);
  ctx.moveTo(0, 6); ctx.lineTo(6, 18 + armSwing);
  ctx.stroke();
  // shirt accent
  if (opts.shirt) {
    ctx.fillStyle = opts.shirt;
    ctx.beginPath();
    ctx.moveTo(-5, -12); ctx.lineTo(5, -12);
    ctx.lineTo(4, -2); ctx.lineTo(-4, -2);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

let walkPhase = 0;

function drawPlayer() {
  const moving = !!(playerVx || playerVy);
  if (moving) walkPhase += 0.25;
  const swing = moving ? Math.sin(walkPhase) * 4 : 0;
  // Vehicle illustration under the player
  drawVehicle(state.pos.x, state.pos.y, state.vehicle, moving);
  drawStickFigure(state.pos.x, state.pos.y - vehicleLift(state.vehicle), { color: '#161513', t: swing, shirt: '#2563a8' });
  // name tag
  const nm = state.name || 'Stick';
  ctx.font = 'bold 11px Helvetica, Arial, sans-serif';
  const tw = ctx.measureText(nm).width + 10;
  ctx.fillStyle = 'rgba(243,238,220,0.9)';
  ctx.strokeStyle = '#161513'; ctx.lineWidth = 2;
  ctx.fillRect(state.pos.x - tw / 2, state.pos.y - 56, tw, 16);
  ctx.strokeRect(state.pos.x - tw / 2, state.pos.y - 56, tw, 16);
  ctx.fillStyle = '#161513';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(nm, state.pos.x, state.pos.y - 48);
}

function vehicleLift(v) {
  switch (v) {
    case 'skateboard': return 4;
    case 'bike':       return 8;
    case 'shittycar':  return 6;
    case 'nicecar':    return 6;
    default:           return 0;
  }
}

function drawVehicle(x, y, v, moving) {
  if (v === 'none') return;
  ctx.save();
  ctx.translate(x, y);
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#161513';
  if (v === 'skateboard') {
    ctx.fillStyle = '#7a5a3a';
    ctx.fillRect(-14, 18, 28, 4);
    ctx.strokeRect(-14, 18, 28, 4);
    ctx.fillStyle = '#161513';
    ctx.beginPath(); ctx.arc(-10, 24, 3, 0, Math.PI*2); ctx.fill();
    ctx.beginPath(); ctx.arc(10, 24, 3, 0, Math.PI*2); ctx.fill();
  } else if (v === 'bike') {
    ctx.fillStyle = '#161513';
    ctx.beginPath(); ctx.arc(-10, 22, 7, 0, Math.PI*2); ctx.stroke();
    ctx.beginPath(); ctx.arc(10, 22, 7, 0, Math.PI*2); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-10, 22); ctx.lineTo(0, 10); ctx.lineTo(10, 22);
    ctx.moveTo(0, 10); ctx.lineTo(0, 4);
    ctx.stroke();
  } else if (v === 'shittycar') {
    ctx.fillStyle = '#a85a2c';
    ctx.fillRect(-22, 8, 44, 16);
    ctx.fillRect(-16, -2, 32, 12);
    ctx.strokeRect(-22, 8, 44, 16);
    ctx.strokeRect(-16, -2, 32, 12);
    ctx.fillStyle = '#cfe6f0';
    ctx.fillRect(-12, 0, 10, 8);
    ctx.fillRect(2, 0, 10, 8);
    ctx.fillStyle = '#161513';
    ctx.beginPath(); ctx.arc(-14, 26, 4, 0, Math.PI*2); ctx.fill();
    ctx.beginPath(); ctx.arc(14, 26, 4, 0, Math.PI*2); ctx.fill();
    // smoke from exhaust
    if (moving) {
      ctx.fillStyle = 'rgba(120,120,120,0.6)';
      ctx.beginPath(); ctx.arc(-26, 14, 4, 0, Math.PI*2); ctx.fill();
      ctx.beginPath(); ctx.arc(-30, 10, 3, 0, Math.PI*2); ctx.fill();
    }
  } else if (v === 'nicecar') {
    // sleek red sports car
    ctx.fillStyle = '#d23a2c';
    ctx.beginPath();
    ctx.moveTo(-26, 22); ctx.lineTo(-22, 10);
    ctx.lineTo(-8, 4); ctx.lineTo(8, 4);
    ctx.lineTo(22, 10); ctx.lineTo(26, 22);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#161513'; ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#1a1b2a';
    ctx.beginPath();
    ctx.moveTo(-18, 12); ctx.lineTo(-6, 6);
    ctx.lineTo(6, 6); ctx.lineTo(18, 12);
    ctx.closePath();
    ctx.fill();
    // wheels
    ctx.fillStyle = '#161513';
    ctx.beginPath(); ctx.arc(-16, 24, 4, 0, Math.PI*2); ctx.fill();
    ctx.beginPath(); ctx.arc(16, 24, 4, 0, Math.PI*2); ctx.fill();
    // headlight
    ctx.fillStyle = '#f3d24a';
    ctx.fillRect(22, 12, 4, 4);
  }
  ctx.restore();
}

function drawNight() {
  const m = state.minutes;
  let dark = 0;
  if (m >= 19 * 60) dark = (m - 19 * 60) / (5 * 60);
  else if (m < 6 * 60) dark = 1 - (m / (6 * 60));
  dark = Util.clamp(dark, 0, 0.55);
  if (dark > 0) {
    ctx.fillStyle = `rgba(10, 14, 30, ${dark})`;
    ctx.fillRect(0, 0, W, H);
  }
}

/* ============================================================
   8. WORLD LOGIC
   ============================================================ */


let playerVx = 0, playerVy = 0;
let nearestBuilding = null;
let nearestNPCEntity = null;

function updateWorld(dt) {
  // movement
  let vx = 0, vy = 0;
  if (Input.down('KeyA') || Input.down('ArrowLeft'))  vx -= 1;
  if (Input.down('KeyD') || Input.down('ArrowRight')) vx += 1;
  if (Input.down('KeyW') || Input.down('ArrowUp'))    vy -= 1;
  if (Input.down('KeyS') || Input.down('ArrowDown'))  vy += 1;
  if (vx && vy) { vx *= 0.7071; vy *= 0.7071; }
  const speed = PLAYER_BASE_SPEED * (VEHICLES[state.vehicle]?.speedMul || 1);
  playerVx = vx * speed;
  playerVy = vy * speed;
  state.pos.x += playerVx * dt;
  state.pos.y += playerVy * dt;
  state.pos.x = Util.clamp(state.pos.x, 16, W - 16);
  state.pos.y = Util.clamp(state.pos.y, 24, H - 16);
  if (vx || vy) state.facing = Math.abs(vx) > Math.abs(vy) ? (vx > 0 ? 'right':'left') : (vy > 0 ? 'down':'up');

  // NPC walking
  tickNPCs(dt);

  // find nearest building (door area)
  const city = CITIES[state.cityId];
  nearestBuilding = null;
  let bestD = 60 * 60;
  // buildings
  for (const b of city.buildings) {
    const isNorth = b.y < ROAD_Y;
    const dx = b.x + b.w / 2;
    const dy = isNorth ? b.y + b.h + 6 : b.y - 6;
    const d2 = (dx - state.pos.x) ** 2 + (dy - state.pos.y) ** 2;
    if (d2 < bestD) { bestD = d2; nearestBuilding = b; }
  }
  // road landmarks (treat as enterable buildings)
  for (const lm of getLandmarks()) {
    const dx = lm.x + lm.w / 2;
    const dy = lm.y + lm.h / 2;
    const d2 = (dx - state.pos.x) ** 2 + (dy - state.pos.y) ** 2;
    if (d2 < bestD) {
      bestD = d2;
      // synthesize a building-like object
      nearestBuilding = { ...lm, w: lm.w, h: lm.h };
    }
  }
  // NPCs
  nearestNPCEntity = nearestNPC();

  // time progression
  state.minutes += MINUTES_PER_SECOND * dt;
  if (state.minutes >= 24 * 60) {
    state.minutes -= 24 * 60;
    state.day += 1;
    onNewDay();
  }

  // passive energy drain
  state.stats.en -= dt * (1 / 60);
  state.stats.en = Util.clamp(state.stats.en, 0, state.stats.enMax);
  if (state.stats.en <= 0) {
    state.stats.hp = Math.max(0, state.stats.hp - dt * 0.5);
  }

  // hint — if both an NPC and a building are in range, pick whichever the
  // player is actually closer to (prevents NPCs from blocking building entry).
  const hintEl = document.getElementById('hint');
  let hint = null;
  let pickNPC = false;
  if (nearestNPCEntity && nearestBuilding) {
    const w = npcWalkState[nearestNPCEntity.id];
    const ny = npcRowY(nearestNPCEntity.row);
    const npcD2 = w ? (w.x - state.pos.x) ** 2 + (ny - state.pos.y) ** 2 : Infinity;
    const bx = nearestBuilding.x + nearestBuilding.w / 2;
    const by = (nearestBuilding.y < ROAD_Y)
      ? nearestBuilding.y + nearestBuilding.h + 6
      : nearestBuilding.y - 6;
    const bD2 = (bx - state.pos.x) ** 2 + (by - state.pos.y) ** 2;
    pickNPC = npcD2 < bD2;
  } else if (nearestNPCEntity) {
    pickNPC = true;
  }
  if (pickNPC && nearestNPCEntity) {
    hint = `Press E to talk to ${nearestNPCEntity.name}`;
    if (Input.pressed('KeyE') || Input.pressed('Space')) interactNPC(nearestNPCEntity);
  } else if (nearestBuilding) {
    hint = `Press E to enter ${nearestBuilding.label}`;
    if (Input.pressed('KeyE') || Input.pressed('Space')) openBuilding(nearestBuilding);
  }
  if (hint) { hintEl.hidden = false; hintEl.textContent = hint; }
  else hintEl.hidden = true;
}

function onNewDay() {
  // banks pay 1% interest on savings each day
  const interest = Math.floor(state.bank * 0.01);
  state.bank += interest;
  // debt grows 2% if any
  if (state.debt > 0) state.debt = Math.ceil(state.debt * 1.02);
  // commodity prices shift (recompute on demand actually)
  if (interest > 0) toast(`Daily interest: +${Util.fmtMoney(interest)}`);
  // mayor election checks
  for (const cid of Object.keys(CITIES)) {
    const q = state.quests['mayor_' + cid];
    if (q && q.stage === 5 && !state.mayors[cid]) {
      // election pending: must be in city to win? we'll resolve when player visits cityhall
    }
  }
}

function render() {
  drawCity();
  drawPlayer();
  drawNight();
}

/* ============================================================
   NPC SYSTEM — sidewalk walkers with mini-challenges
   ============================================================ */

const NPC_DEFS = {
  stickville: [
    { id: 'sv_jen',   name: 'Jen',   row: 'north', archetype: 'delivery', shirt: '#d23a2c', hat: null,
      line: "Run this letter to City Hall. $40 if you're quick.",
      challenge: { type: 'delivery', target: 'cityhall', reward: 40, energy: 8 } },
    { id: 'sv_bo',    name: 'Bo',    row: 'south', archetype: 'trivia',   shirt: '#3a8aff', hat: '#2c2925',
      line: "Trivia for $25 — what stat does the gym mainly raise?",
      challenge: { type: 'trivia', q: 'What stat does the gym mainly raise?', a: 'Strength', choices: ['Charm','Strength','Intelligence','Energy'], reward: 25 } },
    { id: 'sv_marv',  name: 'Marv',  row: 'south', archetype: 'duel',     shirt: '#7a5a3a', hat: null,
      line: "Think you can take me? Bet $50 on a brawl?",
      challenge: { type: 'duel', enemy: { name: 'Marv', str: 3, hp: 50, prize: 100 } } },
  ],
  port: [
    { id: 'po_ahab',  name: 'Ahab',  row: 'north', archetype: 'dare',     shirt: '#2563a8', hat: '#3a3a48',
      line: "I'll pay $35 if you down a stale herring. Lose 10 EN.",
      challenge: { type: 'dare', cost: { en: 10 }, reward: 35 } },
    { id: 'po_lina',  name: 'Lina',  row: 'south', archetype: 'race',     shirt: '#d23a2c', hat: null,
      line: "Race me to the Lighthouse. Faster wheels, faster wins.",
      challenge: { type: 'race', target: 'lighthouse', need: 1.5, reward: 80 } },
    { id: 'po_tom',   name: 'Tom',   row: 'north', archetype: 'trivia',   shirt: '#7a2cd2', hat: null,
      line: "Trivia: what do you sell at the Exchange?",
      challenge: { type: 'trivia', q: 'What do you sell at the Exchange?', a: 'Commodities', choices: ['Children','Commodities','Cars','Clouds'], reward: 30 } },
  ],
  mount: [
    { id: 'mt_kira',  name: 'Kira',  row: 'north', archetype: 'delivery', shirt: '#5a6b8a', hat: '#fff',
      line: "Take this thermos to the Shrine. I can't feel my fingers.",
      challenge: { type: 'delivery', target: 'shrine', reward: 60, energy: 10 } },
    { id: 'mt_olen',  name: 'Olen',  row: 'south', archetype: 'duel',     shirt: '#a85a2c', hat: '#7a5a3a',
      line: "Mountain men brawl for sport. Bet $80?",
      challenge: { type: 'duel', enemy: { name: 'Olen', str: 5, hp: 80, prize: 160 } } },
    { id: 'mt_pip',   name: 'Pip',   row: 'south', archetype: 'dare',     shirt: '#3d6b3a', hat: null,
      line: "Roll in the snow for $25. Costs 8 HP.",
      challenge: { type: 'dare', cost: { hp: 8 }, reward: 25 } },
  ],
  neo: [
    { id: 'ne_kai',   name: 'Kai',   row: 'north', archetype: 'trivia',   shirt: '#ff3ea5', hat: '#ff3ea5',
      line: "Trivia: what runs the city's economy?",
      challenge: { type: 'trivia', q: 'What runs Neo Stickyo?', a: 'Chips', choices: ['Bread','Chips','Lumber','Hay'], reward: 50 } },
    { id: 'ne_zee',   name: 'Zee',   row: 'south', archetype: 'race',     shirt: '#3a8aff', hat: null,
      line: "Race me through the strip. Need real wheels for this one.",
      challenge: { type: 'race', target: 'arcade', need: 2.0, reward: 120 } },
    { id: 'ne_rex',   name: 'Rex',   row: 'north', archetype: 'duel',     shirt: '#d23a2c', hat: '#1a1b2a',
      line: "Cyber dojo dropouts settle it in the street. Brawl?",
      challenge: { type: 'duel', enemy: { name: 'Rex', str: 6, hp: 90, prize: 220 } } },
  ],
  dunes: [
    { id: 'du_zara',  name: 'Zara',  row: 'north', archetype: 'delivery', shirt: '#c46a18', hat: '#fbe7c1',
      line: "Bring this map to the Casino. $70.",
      challenge: { type: 'delivery', target: 'casino', reward: 70, energy: 10 } },
    { id: 'du_omar',  name: 'Omar',  row: 'south', archetype: 'dare',     shirt: '#a85a2c', hat: null,
      line: "Eat a ghost-pepper kebab. -12 HP, +$45.",
      challenge: { type: 'dare', cost: { hp: 12 }, reward: 45 } },
    { id: 'du_yas',   name: 'Yas',   row: 'south', archetype: 'trivia',   shirt: '#7a5a3a', hat: null,
      line: "Trivia: which artifact is buried here?",
      challenge: { type: 'trivia', q: 'Which artifact is buried in the Dunes?', a: 'The Sun Disc of Sand', choices: ['The First Pencil','The Sun Disc of Sand','The Royal Quill','The Frostbound Locket'], reward: 60 } },
  ],
  holm: [
    { id: 'ho_bjorn', name: 'Bjorn', row: 'north', archetype: 'delivery', shirt: '#3d6b3a', hat: '#7a5a3a',
      line: "Take this scroll to the Library. $55.",
      challenge: { type: 'delivery', target: 'library', reward: 55, energy: 8 } },
    { id: 'ho_eva',   name: 'Eva',   row: 'south', archetype: 'trivia',   shirt: '#b48a32', hat: null,
      line: "Trivia: what stat wins the public debate?",
      challenge: { type: 'trivia', q: 'What stat wins the debate?', a: 'Charm + Int', choices: ['Strength','Charm + Int','Energy','Luck'], reward: 60 } },
    { id: 'ho_lars',  name: 'Lars',  row: 'south', archetype: 'duel',     shirt: '#a85a2c', hat: '#fff',
      line: "Honor duel? I won't go easy. $200 prize.",
      challenge: { type: 'duel', enemy: { name: 'Lars', str: 7, hp: 110, prize: 200 } } },
  ],
};

// Walking state per NPC (recomputed per render so we don't mutate save state)
const npcWalkState = {};

function getNPCs() {
  return NPC_DEFS[state.cityId] || [];
}

function npcRowY(row) {
  return row === 'north'
    ? NORTH_SIDEWALK_Y + NORTH_SIDEWALK_H / 2
    : SOUTH_SIDEWALK_Y + SOUTH_SIDEWALK_H / 2;
}

function tickNPCs(dt) {
  const list = getNPCs();
  // South-row NPCs must not cross through the T-stem road; bounce off its sides.
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    let w = npcWalkState[n.id];
    if (!w) {
      // Spread NPCs along the sidewalk; for south-row NPCs, keep them on
      // either the left or right segment so they don't spawn inside the road.
      let x;
      if (n.row === 'south') {
        const onLeft = i % 2 === 0;
        x = onLeft
          ? 90 + Math.random() * (VSIDE_LEFT_X - 120)
          : (VSIDE_RIGHT_X + VSIDE_W) + 30 + Math.random() * (W - (VSIDE_RIGHT_X + VSIDE_W) - 120);
      } else {
        x = 120 + (i + 1) * (W - 240) / (list.length + 1);
      }
      w = npcWalkState[n.id] = { x, dir: i % 2 === 0 ? 1 : -1, t: Math.random() * 6 };
    }
    w.t += dt;
    w.x += w.dir * 22 * dt;
    // Outer bounds
    if (w.x < 60)     { w.x = 60;     w.dir = 1;  }
    if (w.x > W - 60) { w.x = W - 60; w.dir = -1; }
    // South-row NPCs bounce off the T-stem road on either side
    if (n.row === 'south') {
      const gapL = VSIDE_LEFT_X - 4;
      const gapR = VSIDE_RIGHT_X + VSIDE_W + 4;
      if (w.x > gapL && w.x < (gapL + gapR) / 2) { w.x = gapL; w.dir = -1; }
      if (w.x < gapR && w.x >= (gapL + gapR) / 2) { w.x = gapR; w.dir = 1; }
    }
  }
}

function drawNPCs() {
  const list = getNPCs();
  for (const n of list) {
    const w = npcWalkState[n.id];
    if (!w) continue;
    const y = npcRowY(n.row);
    const swing = Math.sin(w.t * 6) * 4;
    drawStickFigure(w.x, y, { color: '#161513', t: swing, shirt: n.shirt, hat: n.hat });
    // name floating
    ctx.fillStyle = 'rgba(243,238,220,0.85)';
    ctx.strokeStyle = '#161513'; ctx.lineWidth = 1.5;
    ctx.font = 'bold 9px Helvetica, Arial, sans-serif';
    const tw = ctx.measureText(n.name).width + 8;
    ctx.fillRect(w.x - tw / 2, y - 46, tw, 12);
    ctx.strokeRect(w.x - tw / 2, y - 46, tw, 12);
    ctx.fillStyle = '#161513';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(n.name, w.x, y - 40);
    // exclamation if has unfinished challenge
    if (!state.npcQuests[n.id]?.done) {
      ctx.fillStyle = '#d23a2c';
      ctx.font = 'bold 12px Helvetica';
      ctx.fillText('!', w.x + tw/2 + 6, y - 40);
    }
  }
}

function nearestNPC() {
  const list = getNPCs();
  let best = null, bestD = 50 * 50;
  for (const n of list) {
    const w = npcWalkState[n.id];
    if (!w) continue;
    const y = npcRowY(n.row);
    const d2 = (w.x - state.pos.x) ** 2 + (y - state.pos.y) ** 2;
    if (d2 < bestD) { best = n; bestD = d2; }
  }
  return best;
}

function interactNPC(n) {
  const status = state.npcQuests[n.id] || { done: false, attempts: 0 };
  state.npcQuests[n.id] = status;
  // Build modal-like prompt using miniModal
  const ch = n.challenge;
  let body = '';
  if (status.done) {
    body = `<div class="panel"><h3>${n.name}</h3><p>"Already paid you. Catch you later."</p></div>`;
    showMini(body, [{ label: 'Bye', primary: true, fn: () => closeMini() }]);
    return;
  }
  if (ch.type === 'trivia') {
    body = `<div class="panel"><h3>${n.name}</h3><p>"${n.line}"</p><p><b>${ch.q}</b></p></div>`;
    const buttons = ch.choices.map(c => ({
      label: c,
      fn: () => {
        if (c === ch.a) {
          state.cash += ch.reward;
          status.done = true;
          gainRep(state.cityId, 1);
          toast(`${n.name}: "Right! +${Util.fmtMoney(ch.reward)}"`);
        } else {
          state.stats.en = Math.max(0, state.stats.en - 4);
          toast(`${n.name}: "Wrong. Read a book."`);
        }
        closeMini(); autosave();
      },
    }));
    showMini(body, buttons);
  } else if (ch.type === 'dare') {
    const costStr = ch.cost.hp ? `-${ch.cost.hp} HP` : `-${ch.cost.en} EN`;
    body = `<div class="panel"><h3>${n.name}</h3><p>"${n.line}"</p><p>Reward: ${Util.fmtMoney(ch.reward)} · Cost: ${costStr}</p></div>`;
    showMini(body, [
      { label: 'Take the dare', primary: true, fn: () => {
          if (ch.cost.hp) state.stats.hp = Math.max(1, state.stats.hp - ch.cost.hp);
          if (ch.cost.en) state.stats.en = Math.max(0, state.stats.en - ch.cost.en);
          state.cash += ch.reward;
          status.done = true;
          gainRep(state.cityId, 1);
          toast(`+${Util.fmtMoney(ch.reward)} from ${n.name}`);
          closeMini(); autosave(); updateHUD();
      }},
      { label: 'Pass', fn: () => closeMini() },
    ]);
  } else if (ch.type === 'duel') {
    body = `<div class="panel"><h3>${n.name}</h3><p>"${n.line}"</p><p>Win and take ${Util.fmtMoney(ch.enemy.prize)}.</p></div>`;
    showMini(body, [
      { label: 'Throw down', primary: true, fn: () => {
          closeMini();
          startCombat({ ...ch.enemy, onWin: () => { status.done = true; gainRep(state.cityId, 2); autosave(); } });
      }},
      { label: 'Walk away', fn: () => closeMini() },
    ]);
  } else if (ch.type === 'delivery') {
    body = `<div class="panel"><h3>${n.name}</h3><p>"${n.line}"</p><p>Find the building marked <b>${ch.target}</b> in this city, enter it, and the delivery counts. Reward on delivery: ${Util.fmtMoney(ch.reward)}.</p></div>`;
    showMini(body, [
      { label: 'Take the job', primary: true, fn: () => {
          status.active = true;
          status.target = ch.target;
          status.reward = ch.reward;
          status.energy = ch.energy;
          status.from = n.id;
          state.stats.en = Math.max(0, state.stats.en - (ch.energy || 0));
          toast(`Delivery: head to ${ch.target}`);
          closeMini(); autosave();
      }},
      { label: 'Not now', fn: () => closeMini() },
    ]);
  } else if (ch.type === 'race') {
    const speed = VEHICLES[state.vehicle].speedMul;
    const ok = speed >= (ch.need - 0.001);
    body = `<div class="panel"><h3>${n.name}</h3><p>"${n.line}"</p><p>Needs vehicle speed ≥ ${ch.need.toFixed(1)}. Yours: ${speed.toFixed(2)} (${VEHICLES[state.vehicle].name}).</p></div>`;
    showMini(body, [
      { label: ok ? 'Race!' : 'Need a faster ride', disabled: !ok, primary: true,
        fn: () => {
          if (!ok) return;
          // Outcome based on speed margin
          const win = Math.random() < Util.clamp(0.3 + (speed - ch.need) * 0.4, 0.3, 0.95);
          advanceTime(20);
          if (win) {
            state.cash += ch.reward;
            status.done = true;
            gainRep(state.cityId, 2);
            toast(`Won the race! +${Util.fmtMoney(ch.reward)}`);
          } else {
            toast('Lost the race. Try a faster ride.');
          }
          closeMini(); autosave();
      }},
      { label: 'Decline', fn: () => closeMini() },
    ]);
  }
}

function showMini(html, buttons) {
  const body = document.getElementById('miniBody');
  body.innerHTML = html;
  const acts = document.createElement('div');
  acts.className = 'actions';
  for (const b of buttons) {
    const btn = document.createElement('button');
    btn.className = b.primary ? 'btn-primary' : 'btn';
    btn.textContent = b.label;
    btn.disabled = !!b.disabled;
    btn.addEventListener('click', b.fn);
    acts.appendChild(btn);
  }
  body.appendChild(acts);
  openModal('miniModal');
}
function closeMini() { closeModal('miniModal'); }

// Called when player enters a building — finishes any matching delivery quest
function checkDeliveryAt(building) {
  for (const npcId of Object.keys(state.npcQuests)) {
    const q = state.npcQuests[npcId];
    if (!q || !q.active || q.done) continue;
    if (q.target === building.type) {
      state.cash += q.reward;
      q.done = true; q.active = false;
      gainRep(state.cityId, 2);
      toast(`Delivery complete! +${Util.fmtMoney(q.reward)}`);
      autosave();
    }
  }
}

/* ============================================================
   9. UI: HUD + MODALS
   ============================================================ */

function updateHUD() {
  const $ = id => document.getElementById(id);
  $('hudDay').textContent  = state.day;
  $('hudTime').textContent = Util.fmtTime(state.minutes);
  $('hudCity').textContent = CITIES[state.cityId].name;
  $('hudCash').textContent = Math.round(state.cash).toLocaleString('en-US');
  $('hudBank').textContent = Math.round(state.bank).toLocaleString('en-US');
  $('barHp').style.width = (state.stats.hp / state.stats.hpMax * 100) + '%';
  $('barEn').style.width = (state.stats.en / state.stats.enMax * 100) + '%';
  $('hpTxt').textContent = Math.round(state.stats.hp);
  $('enTxt').textContent = Math.round(state.stats.en);
}

function toast(text, duration = 2000) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.hidden = true; }, duration);
}

function openModal(id) { document.getElementById(id).hidden = false; }
function closeModal(id) { document.getElementById(id).hidden = true; }
function isAnyModalOpen() {
  return ['buildingModal','mapModal','questModal','sheetModal','menuModal','miniModal','helpModal']
    .some(i => !document.getElementById(i).hidden);
}
function closeAllModals() {
  ['buildingModal','mapModal','questModal','sheetModal','menuModal','miniModal','helpModal']
    .forEach(i => document.getElementById(i).hidden = true);
}

/* ============================================================
   10. ACTIVITIES (BUILDING ACTIONS)
   ============================================================ */

// Each building type returns a list of action objects:
// { label, meta?, req?, disabled?, fn }
// fn() executes the action.

function actionsForBuilding(b) {
  switch (b.type) {
    case 'mcsticks':   return jobActions('mcsticks',  'Burger flipper', 6, 14, { en: 25, hpRegen: 0 }, ['Trainee','Fry Cook','Shift Lead','Manager','Regional VP']);
    case 'newlines':   return jobActions('newlines',  'Office worker',  9, 30, { en: 30, intReq: [0,2,4,6,9] }, ['Mailroom','Junior Analyst','Analyst','Senior','Director']);
    case 'tech':       return jobActions('tech',      'Tech engineer', 14, 60, { en: 35, intReq: [0,4,7,10,14] }, ['Intern','Engineer I','Engineer II','Lead','Architect']);
    case 'noodle':     return jobActions('noodle',    'Noodle slinger', 7, 16, { en: 25 }, ['Dishwasher','Server','Chef','Head Chef','Owner']);
    case 'tavern':     return jobActions('tavern',    'Tavern barback', 8, 20, { en: 28, chaReq:[0,2,4,6,8] }, ['Barback','Bartender','Lead Bar','Manager','Owner']);
    case 'lodge':      return jobActions('lodge',     'Lodge guide',    9, 22, { en: 30, strReq:[0,2,4,6,8] }, ['Porter','Guide','Lead Guide','Outfitter','Owner']);
    case 'cafe':       return jobActions('cafe',      'Cafe barista',   8, 18, { en: 24, chaReq:[0,2,4,6,8] }, ['Trainee','Barista','Lead','Manager','Owner']);
    case 'docks':      return docksActions();
    case 'lumber':     return lumberActions();
    case 'mine':       return mineActions();
    case 'gemshop':    return gemActions();
    case 'spice':      return spiceActions();
    case 'exchange':   return exchangeActions();
    case 'arcade':     return arcadeActions();
    case 'casino':     return casinoActions();
    case 'racetrack':  return racetrackActions();
    case 'dig':        return digActions();
    case 'shrine':     return shrineActions();
    case 'lighthouse': return lighthouseActions();
    case 'museum':     return museumActions();
    case 'library':    return libraryActions();
    case 'parliament': return parliamentActions();
    case 'dojo':       return dojoActions();
    case 'gym':        return gymActions();
    case 'uos':        return uosActions();
    case 'club':       return clubActions();
    case 'bank':       return bankActions();
    case 'store':      return storeActions();
    case 'pawn':       return pawnActions();
    case 'liquor':     return liquorActions();
    case 'home':       return homeActions();
    case 'garage':     return garageActions();
    case 'cityhall':   return cityHallActions();
    case 'busstop':    return [{ label:'Open Greyhog Bus map', fn: () => { closeModal('buildingModal'); openMap(); } }];
    default:           return [{ label:'Nothing to do here', disabled:true, fn:()=>{} }];
  }
}

/* ---------- Generic job system ---------- */

function jobActions(jobId, baseName, basePay, payPerLevel, opts, titles) {
  const j = state.jobs[jobId] || { level: 0, shifts: 0 };
  const titleList = titles || ['Worker','Senior','Lead','Manager','Director'];
  const reqMap = {
    intReq: opts.intReq, chaReq: opts.chaReq, strReq: opts.strReq,
  };
  const list = [];
  const pay = Math.round(basePay + payPerLevel * j.level);
  const enCost = opts.en || 25;
  const hours = 4;
  list.push({
    label: `Work a shift  (${titleList[j.level]})`,
    meta: `+${Util.fmtMoney(pay)} · -${enCost} EN · ${hours}h`,
    disabled: state.stats.en < enCost,
    fn: () => {
      state.cash += pay;
      state.stats.en -= enCost;
      advanceTime(hours * 60);
      const cityRep = state.cityId;
      gainRep(cityRep, 1);
      if (Math.random() < 0.15) state.stats.cha = Math.min(20, state.stats.cha + 1);
      const job = state.jobs[jobId] = state.jobs[jobId] || { level: 0, shifts: 0 };
      job.shifts += 1;
      toast(`+${Util.fmtMoney(pay)} earned at ${baseName}`);
      checkLocalQuests();
      autosave();
      refreshBuildingModal();
    },
  });
  // promotion
  if (j.level < titleList.length - 1) {
    const need = 5 + j.level * 4;
    let reqText = `Need ${need} shifts`;
    let reqOk = (j.shifts || 0) >= need;
    if (reqMap.intReq && reqMap.intReq[j.level + 1]) {
      reqText += ` & Int ${reqMap.intReq[j.level + 1]}`;
      reqOk = reqOk && state.stats.int >= reqMap.intReq[j.level + 1];
    }
    if (reqMap.chaReq && reqMap.chaReq[j.level + 1]) {
      reqText += ` & Cha ${reqMap.chaReq[j.level + 1]}`;
      reqOk = reqOk && state.stats.cha >= reqMap.chaReq[j.level + 1];
    }
    if (reqMap.strReq && reqMap.strReq[j.level + 1]) {
      reqText += ` & Str ${reqMap.strReq[j.level + 1]}`;
      reqOk = reqOk && state.stats.str >= reqMap.strReq[j.level + 1];
    }
    list.push({
      label: `Apply for promotion → ${titleList[j.level + 1]}`,
      meta: reqText,
      disabled: !reqOk,
      fn: () => {
        const job = state.jobs[jobId];
        job.level += 1; job.shifts = 0;
        toast(`Promoted to ${titleList[job.level]}`);
        checkLocalQuests();
        autosave();
        refreshBuildingModal();
      },
    });
  }
  return list;
}

function advanceTime(mins) {
  state.minutes += mins;
  while (state.minutes >= 24 * 60) {
    state.minutes -= 24 * 60;
    state.day += 1;
    onNewDay();
  }
}

function gainRep(cid, amount) {
  state.rep[cid] = (state.rep[cid] || 0) + amount;
  // mayor stage advancement automatically
  const q = state.quests['mayor_' + cid];
  if (q) {
    if (q.stage === 1 && state.rep[cid] >= 25) { q.stage = 2; toast('Mayor quest: reputation 25 reached'); }
    if (q.stage === 3 && state.rep[cid] >= 60) { q.stage = 4; toast('Mayor quest: reputation 60 reached'); }
  }
}

/* ---------- Gym ---------- */

function gymActions() {
  const cost = 30, en = 22, gain = 1;
  return [
    { label: 'Lift weights', meta: `+1 STR · -${en} EN · -${Util.fmtMoney(cost)} · 2h`,
      disabled: state.stats.en < en || state.cash < cost,
      fn: () => { state.cash -= cost; state.stats.en -= en; state.stats.str = Math.min(20, state.stats.str + gain); state.stats.hpMax = Math.min(300, state.stats.hpMax + 4); advanceTime(120); toast('+1 Strength'); refreshBuildingModal(); autosave(); },
    },
    { label: 'Run on treadmill', meta: `+5 EN max · -${en} EN · -${Util.fmtMoney(20)} · 1h`,
      disabled: state.cash < 20,
      fn: () => { state.cash -= 20; state.stats.enMax = Math.min(300, state.stats.enMax + 5); advanceTime(60); toast('Endurance up'); refreshBuildingModal(); autosave(); },
    },
    { label: 'Spar with the trainer', meta: `Fight · prize $50 · 1h`,
      disabled: state.stats.en < 20,
      fn: () => { startCombat({ name:'Trainer Bruno', str:Math.max(2,state.stats.str), hp:60, prize:50, isSpar:true }); },
    },
  ];
}

/* ---------- University ---------- */

function uosActions() {
  const tuition = 200, en = 30;
  return [
    { label: 'Take a class', meta: `+1 INT · -${en} EN · -${Util.fmtMoney(tuition)} · 4h`,
      disabled: state.cash < tuition || state.stats.en < en,
      fn: () => {
        state.cash -= tuition; state.stats.en -= en; advanceTime(240);
        // chance based on current INT to "pass"
        const passChance = 0.6 + Math.min(0.3, state.stats.int * 0.03);
        if (Math.random() < passChance) {
          state.stats.int = Math.min(20, state.stats.int + 1);
          state.edu.classesPassed += 1;
          toast('+1 Intelligence — class passed');
        } else {
          toast('Failed the quiz, but you learned a little');
          if (Math.random() < 0.5) state.stats.int = Math.min(20, state.stats.int + 1);
        }
        checkLocalQuests();
        refreshBuildingModal(); autosave();
      },
    },
    { label: 'Read in the library', meta: `+1 INT · -10 EN · free · 2h`,
      disabled: state.stats.en < 10,
      fn: () => { state.stats.en -= 10; advanceTime(120); if (Math.random() < 0.5) { state.stats.int = Math.min(20, state.stats.int+1); toast('+1 Intelligence'); } else toast('Quiet study'); refreshBuildingModal(); autosave(); },
    },
  ];
}

/* ---------- Club ---------- */

function clubActions() {
  return [
    { label: 'Chat people up', meta: `+1 CHA · -15 EN · -${Util.fmtMoney(20)} · 2h`,
      disabled: state.cash < 20 || state.stats.en < 15,
      fn: () => { state.cash -= 20; state.stats.en -= 15; advanceTime(120); state.stats.cha = Math.min(20, state.stats.cha + 1); toast('+1 Charm'); refreshBuildingModal(); autosave(); },
    },
    { label: 'Play blackjack', meta: 'Min bet $25', disabled: state.cash < 25,
      fn: () => startBlackjack(25),
    },
    { label: 'Pick a fight in the alley', meta: 'Risky · prize varies',
      disabled: state.stats.en < 15,
      fn: () => startCombat({ name:'Drunken Brawler', str:Math.max(2, Math.floor(state.day/2)+2), hp: 70, prize: 80 }),
    },
  ];
}

/* ---------- Bank ---------- */

function bankActions() {
  const list = [];
  list.push({ label: 'Deposit $100', disabled: state.cash < 100,
    fn: () => { state.cash -= 100; state.bank += 100; toast('Deposited $100'); refreshBuildingModal(); autosave(); }});
  list.push({ label: 'Deposit $1,000', disabled: state.cash < 1000,
    fn: () => { state.cash -= 1000; state.bank += 1000; toast('Deposited $1,000'); refreshBuildingModal(); autosave(); }});
  list.push({ label: 'Deposit ALL cash', disabled: state.cash <= 0,
    fn: () => { const c = state.cash; state.bank += c; state.cash = 0; toast('Deposited ' + Util.fmtMoney(c)); refreshBuildingModal(); autosave(); }});
  list.push({ label: 'Withdraw $100', disabled: state.bank < 100,
    fn: () => { state.bank -= 100; state.cash += 100; toast('Withdrew $100'); refreshBuildingModal(); autosave(); }});
  list.push({ label: 'Withdraw ALL savings', disabled: state.bank <= 0,
    fn: () => { const b = state.bank; state.cash += b; state.bank = 0; toast('Withdrew ' + Util.fmtMoney(b)); refreshBuildingModal(); autosave(); }});
  if (state.debt <= 0) {
    list.push({ label: 'Take a $1,000 loan (2% daily interest)',
      fn: () => { state.cash += 1000; state.debt = 1000; toast('+$1,000 loan'); refreshBuildingModal(); autosave(); }});
  } else {
    list.push({ label: `Repay debt (${Util.fmtMoney(state.debt)})`, disabled: state.cash < state.debt,
      fn: () => { state.cash -= state.debt; state.debt = 0; toast('Debt cleared'); refreshBuildingModal(); autosave(); }});
  }
  return list;
}

/* ---------- Convenience Store ---------- */

function storeActions() {
  return [
    { label: 'Buy a sandwich (+30 EN)', meta: '-$8',
      disabled: state.cash < 8,
      fn: () => { state.cash -= 8; state.stats.en = Util.clamp(state.stats.en + 30, 0, state.stats.enMax); toast('+30 EN'); refreshBuildingModal(); autosave(); }},
    { label: 'Buy a coffee (+10 EN)', meta: '-$3',
      disabled: state.cash < 3,
      fn: () => { state.cash -= 3; state.stats.en = Util.clamp(state.stats.en + 10, 0, state.stats.enMax); toast('+10 EN'); refreshBuildingModal(); autosave(); }},
    { label: 'Buy bandages (+25 HP)', meta: '-$15',
      disabled: state.cash < 15,
      fn: () => { state.cash -= 15; state.stats.hp = Util.clamp(state.stats.hp + 25, 0, state.stats.hpMax); toast('+25 HP'); refreshBuildingModal(); autosave(); }},
    { label: 'Buy a lottery ticket', meta: '-$5',
      disabled: state.cash < 5,
      fn: () => {
        state.cash -= 5;
        const r = Math.random();
        if (r < 0.001) { state.cash += 100000; toast('JACKPOT! +$100,000'); }
        else if (r < 0.02) { state.cash += 500; toast('Won $500!'); }
        else if (r < 0.15) { state.cash += 20; toast('Won $20'); }
        else toast('Better luck tomorrow');
        refreshBuildingModal(); autosave();
      }},
  ];
}

/* ---------- Pawn Shop ---------- */

function pawnActions() {
  const inv = Object.entries(state.inventory).filter(([k,v]) => v > 0);
  const list = [];
  // sell artifacts? no, they should be kept; we’ll just sell trinkets
  const trinkets = [
    { id: 'trinket', name: 'Old trinket', buy: 40, sell: 25 },
    { id: 'pocketwatch', name: 'Pocket watch', buy: 200, sell: 150 },
    { id: 'pendant', name: 'Lucky pendant (+5 cha)', buy: 800, sell: 500 },
  ];
  for (const t of trinkets) {
    list.push({
      label: `Buy ${t.name}`, meta: '-' + Util.fmtMoney(t.buy),
      disabled: state.cash < t.buy,
      fn: () => {
        state.cash -= t.buy;
        state.inventory[t.id] = (state.inventory[t.id] || 0) + 1;
        if (t.id === 'pendant') state.stats.cha += 5;
        toast(`Bought ${t.name}`);
        refreshBuildingModal(); autosave();
      },
    });
  }
  for (const [id, count] of inv) {
    const t = trinkets.find(x => x.id === id);
    if (t) list.push({
      label: `Sell ${t.name} (${count})`, meta: '+' + Util.fmtMoney(t.sell),
      fn: () => { state.cash += t.sell; state.inventory[id] -= 1; toast(`Sold ${t.name}`); refreshBuildingModal(); autosave(); },
    });
  }
  return list;
}

/* ---------- Liquor Store ---------- */

function liquorActions() {
  return [
    { label: 'Buy beer (+1 CHA, -5 INT)', meta: '-$10',
      disabled: state.cash < 10,
      fn: () => { state.cash -= 10; state.stats.cha = Math.min(20, state.stats.cha + 1); state.stats.int = Math.max(1, state.stats.int - 1); toast('Cheers'); refreshBuildingModal(); autosave(); }},
    { label: 'Buy whiskey (+2 CHA, -2 INT)', meta: '-$30',
      disabled: state.cash < 30,
      fn: () => { state.cash -= 30; state.stats.cha = Math.min(20, state.stats.cha + 2); state.stats.int = Math.max(1, state.stats.int - 2); toast('Smooth'); refreshBuildingModal(); autosave(); }},
    { label: 'Buy energy drink (+40 EN)', meta: '-$12',
      disabled: state.cash < 12,
      fn: () => { state.cash -= 12; state.stats.en = Util.clamp(state.stats.en + 40, 0, state.stats.enMax); toast('+40 EN'); refreshBuildingModal(); autosave(); }},
  ];
}

/* ---------- Home / Sleep ---------- */

function homeActions() {
  const tier = state.properties[state.cityId] || 0;
  const cur = HOUSING_TIERS[tier];
  const list = [];
  // Sleep
  list.push({
    label: cur.sleepFull ? 'Sleep until morning (full EN)' : `Crash here (+${cur.enRecover} EN, +${cur.hpRecover} HP)`,
    meta: 'Advances to 8:00am',
    fn: () => {
      let mins = 8 * 60 - state.minutes;
      if (mins <= 0) mins += 24 * 60;
      advanceTime(mins);
      if (cur.sleepFull) state.stats.en = state.stats.enMax;
      else state.stats.en = Util.clamp(state.stats.en + cur.enRecover, 0, state.stats.enMax);
      state.stats.hp = Util.clamp(state.stats.hp + cur.hpRecover, 0, state.stats.hpMax);
      toast('A new day dawns');
      refreshBuildingModal(); autosave();
    },
  });
  // Show all upgrade tiers (one per row), disabling those out of reach
  for (let t = 1; t < HOUSING_TIERS.length; t++) {
    const tt = HOUSING_TIERS[t];
    if (t <= tier) {
      list.push({ label: `✓ ${tt.name} owned`, disabled: true, fn: () => {} });
    } else {
      list.push({
        label: `Upgrade to ${tt.name}`,
        meta: `${Util.fmtMoney(tt.cost)}  ·  EN +${tt.enRecover} · HP +${tt.hpRecover}${tt.sleepFull ? ' · Full sleep' : ''}`,
        disabled: state.cash < tt.cost || t !== tier + 1,
        fn: () => {
          state.cash -= tt.cost;
          state.properties[state.cityId] = t;
          toast(`Upgraded to ${tt.name}`);
          refreshBuildingModal(); autosave();
        },
      });
    }
  }
  return list;
}

function garageActions() {
  const list = [];
  list.push({
    label: `Current ride: ${VEHICLES[state.vehicle].name}`,
    meta: `Speed x${VEHICLES[state.vehicle].speedMul.toFixed(2)} · Bus fare x${VEHICLES[state.vehicle].fareMul.toFixed(2)}`,
    disabled: true, fn: () => {},
  });
  const order = ['skateboard', 'bike', 'shittycar', 'nicecar'];
  const owned = vehicleRank(state.vehicle);
  for (const k of order) {
    const v = VEHICLES[k];
    const r = vehicleRank(k);
    if (r <= owned) {
      list.push({ label: `✓ ${v.name} owned`, disabled: true, fn: () => {} });
    } else {
      list.push({
        label: `Buy ${v.name}`,
        meta: `${Util.fmtMoney(v.cost)} · Speed x${v.speedMul.toFixed(2)}`,
        disabled: state.cash < v.cost,
        fn: () => {
          state.cash -= v.cost;
          state.vehicle = k;
          toast(`Bought ${v.name}`);
          refreshBuildingModal(); autosave();
        },
      });
    }
  }
  if (state.vehicle !== 'none') {
    list.push({
      label: 'Park (go on foot)',
      fn: () => { state.vehicle = 'none'; toast('Walking now'); refreshBuildingModal(); autosave(); },
    });
  }
  return list;
}

function vehicleRank(v) {
  const order = ['none', 'skateboard', 'bike', 'shittycar', 'nicecar'];
  return order.indexOf(v);
}

/* ---------- City Hall (mayor questline) ---------- */

function cityHallActions() {
  const cid = state.cityId;
  const qid = 'mayor_' + cid;
  let q = state.quests[qid];
  const list = [];
  if (state.mayors[cid]) {
    list.push({ label: `You are Mayor of ${CITIES[cid].name}`, disabled: true, fn:()=>{} });
    list.push({ label: 'Collect monthly stipend ($500)',
      fn: () => { state.cash += 500; toast('+$500 stipend'); advanceTime(60); refreshBuildingModal(); autosave(); }});
    return list;
  }
  if (!q) {
    list.push({ label: 'Register your candidacy ($100)', meta: 'Start the mayor questline',
      disabled: state.cash < 100,
      fn: () => { state.cash -= 100; state.quests[qid] = { stage: 1, vars: {} }; toast('Candidacy registered'); refreshBuildingModal(); autosave(); }});
    return list;
  }
  const stage = q.stage;
  list.push({ label: `Mayor questline · stage ${stage + 1}/6: ${MAYOR_STAGES[stage].label}`, disabled: true, fn:()=>{} });
  if (stage === 1) {
    list.push({ label: `Current rep: ${state.rep[cid]||0}/25`, disabled: true, fn:()=>{} });
  } else if (stage === 2) {
    list.push({ label: 'Donate $2,500 to local causes',
      disabled: state.cash < 2500,
      fn: () => { state.cash -= 2500; q.stage = 3; toast('Donation accepted'); gainRep(cid, 5); refreshBuildingModal(); autosave(); }});
  } else if (stage === 3) {
    list.push({ label: `Current rep: ${state.rep[cid]||0}/60`, disabled: true, fn:()=>{} });
  } else if (stage === 4) {
    list.push({ label: 'Take the public debate stage',
      meta: state.stats.cha >= 8 && state.stats.int >= 8 ? 'Ready' : 'Need Cha 8 + Int 8',
      disabled: !(state.stats.cha >= 8 && state.stats.int >= 8),
      fn: () => {
        // chance scales with cha+int
        const chance = Util.clamp((state.stats.cha + state.stats.int) / 30, 0.4, 0.95);
        advanceTime(180);
        if (Math.random() < chance) { q.stage = 5; toast('Debate won!'); gainRep(cid, 10); }
        else toast('Debate lost. Try again.');
        refreshBuildingModal(); autosave();
      }});
  } else if (stage === 5) {
    list.push({ label: 'Hold the election',
      fn: () => {
        const chance = Util.clamp((state.rep[cid]||0) / 100 + (state.stats.cha + state.stats.int) / 60, 0.3, 0.95);
        advanceTime(8 * 60);
        if (Math.random() < chance) {
          state.mayors[cid] = true;
          q.stage = 6;
          toast(`Elected Mayor of ${CITIES[cid].name}`);
          state.cash += 2000;
          checkAllMayors();
        } else {
          toast('You lost the election. Build more rep.');
          q.stage = 3; // setback
        }
        refreshBuildingModal(); autosave();
      }});
  }
  return list;
}

function checkAllMayors() {
  if (Object.keys(CITIES).every(c => state.mayors[c])) {
    toast('SUPREME MAYOR — you rule all six cities!');
  }
}

/* ---------- Docks (commodity: fish) ---------- */

function getCommodityPrice(comm) {
  // pseudo-random walk based on day
  const seed = (state.day * 31 + comm.charCodeAt(0) * 17) % 97;
  const base = { fish:18, lumber:35, ore:55, gems:120, chips:80, spice:65 }[comm] || 30;
  return Math.round(base * (0.7 + (seed / 97) * 0.9));
}

function docksActions() {
  const price = getCommodityPrice('fish');
  return [
    { label: 'Work the docks', meta: '+$25 · -25 EN · 4h',
      disabled: state.stats.en < 25,
      fn: () => { state.cash += 25; state.stats.en -= 25; advanceTime(240); gainRep('port', 1); toast('Earned $25'); refreshBuildingModal(); autosave(); }},
    { label: `Buy fish @ ${Util.fmtMoney(price)} each`, meta: 'Today\'s catch price',
      disabled: state.cash < price,
      fn: () => { state.cash -= price; state.commodities.fish += 1; toast('+1 fish'); refreshBuildingModal(); autosave(); }},
    { label: `Buy 10 fish (${Util.fmtMoney(price*10)})`,
      disabled: state.cash < price * 10,
      fn: () => { state.cash -= price*10; state.commodities.fish += 10; toast('+10 fish'); checkLocalQuests(); refreshBuildingModal(); autosave(); }},
    { label: `Sell ALL fish (you have ${state.commodities.fish}) @ ${Util.fmtMoney(price)}`,
      disabled: state.commodities.fish <= 0,
      fn: () => { const v = state.commodities.fish * price; state.cash += v; state.commodities.fish = 0; toast(`Sold for ${Util.fmtMoney(v)}`); refreshBuildingModal(); autosave(); }},
  ];
}

function lumberActions() {
  const price = getCommodityPrice('lumber');
  return [
    { label: 'Chop wood', meta: '+$30 · -30 EN · +0.2 STR avg · 4h',
      disabled: state.stats.en < 30,
      fn: () => {
        state.cash += 30; state.stats.en -= 30; advanceTime(240); gainRep('port', 1);
        if (Math.random() < 0.2) { state.stats.str = Math.min(20, state.stats.str+1); toast('+1 STR'); }
        else toast('Earned $30');
        refreshBuildingModal(); autosave();
      }},
    { label: `Buy lumber @ ${Util.fmtMoney(price)}`,
      disabled: state.cash < price,
      fn: () => { state.cash -= price; state.commodities.lumber += 1; toast('+1 lumber'); refreshBuildingModal(); autosave(); }},
    { label: `Sell ALL lumber (you have ${state.commodities.lumber}) @ ${Util.fmtMoney(price)}`,
      disabled: state.commodities.lumber <= 0,
      fn: () => { const v = state.commodities.lumber * price; state.cash += v; state.commodities.lumber = 0; toast(`Sold for ${Util.fmtMoney(v)}`); refreshBuildingModal(); autosave(); }},
  ];
}

function exchangeActions() {
  const list = [];
  for (const c of ['fish','lumber','ore','gems','chips','spice']) {
    const price = getCommodityPrice(c);
    list.push({ label: `${c.toUpperCase()} — sell @ ${Util.fmtMoney(price)} (you have ${state.commodities[c]})`,
      disabled: state.commodities[c] <= 0,
      fn: () => {
        const v = state.commodities[c] * price; state.cash += v; state.commodities[c] = 0;
        toast(`Sold for ${Util.fmtMoney(v)}`);
        // local quest check
        const q = state.quests['q_tides'];
        if (q && q.stage === 1 && c === 'fish' && price > 30) { q.stage = 2; toast('Tides quest progressed'); }
        if (q && q.stage === 2 && v >= 500) { q.stage = 3; markQuestDone('q_tides'); toast('Tides quest complete'); }
        refreshBuildingModal(); autosave();
      }});
  }
  return list;
}

function mineActions() {
  return [
    { label: 'Mine for ore', meta: '+$40 · -30 EN · +1 ore · 4h',
      disabled: state.stats.en < 30,
      fn: () => { state.cash += 40; state.stats.en -= 30; state.commodities.ore += 1; advanceTime(240); gainRep('mount', 1); if (Math.random() < 0.15) { state.commodities.gems += 1; toast('Found a gem!'); } else toast('+1 ore, +$40'); refreshBuildingModal(); autosave(); }},
    { label: 'Deep dig (Str 5)', meta: '+$80 · -50 EN · 6h',
      disabled: state.stats.str < 5 || state.stats.en < 50,
      fn: () => { state.cash += 80; state.stats.en -= 50; state.commodities.ore += 2; if (Math.random() < 0.3) state.commodities.gems += 1; advanceTime(360); gainRep('mount', 2); toast('Deep dig payout'); refreshBuildingModal(); autosave(); }},
    { label: `Sell ore (${state.commodities.ore}) @ ${Util.fmtMoney(getCommodityPrice('ore'))}`,
      disabled: state.commodities.ore <= 0,
      fn: () => { const v = state.commodities.ore * getCommodityPrice('ore'); state.cash += v; state.commodities.ore = 0; toast(`Sold for ${Util.fmtMoney(v)}`); refreshBuildingModal(); autosave(); }},
  ];
}

function gemActions() {
  return [
    { label: `Sell gems (${state.commodities.gems}) @ ${Util.fmtMoney(getCommodityPrice('gems'))}`,
      disabled: state.commodities.gems <= 0,
      fn: () => { const v = state.commodities.gems * getCommodityPrice('gems'); state.cash += v; state.commodities.gems = 0; toast(`Sold for ${Util.fmtMoney(v)}`); refreshBuildingModal(); autosave(); }},
    { label: 'Cut & polish (Int 4) +30% on next gem batch', meta: 'free · 1h',
      disabled: state.stats.int < 4 || state.commodities.gems <= 0,
      fn: () => { advanceTime(60); state.cash += Math.floor(state.commodities.gems * getCommodityPrice('gems') * 1.3); state.commodities.gems = 0; toast('Polished and sold for premium'); refreshBuildingModal(); autosave(); }},
  ];
}

function spiceActions() {
  const price = getCommodityPrice('spice');
  return [
    { label: `Buy spice @ ${Util.fmtMoney(price)}`,
      disabled: state.cash < price,
      fn: () => { state.cash -= price; state.commodities.spice += 1; toast('+1 spice'); refreshBuildingModal(); autosave(); }},
    { label: `Buy 10 spice`,
      disabled: state.cash < price * 10,
      fn: () => { state.cash -= price*10; state.commodities.spice += 10; toast('+10 spice'); refreshBuildingModal(); autosave(); }},
    { label: `Sell ALL spice (${state.commodities.spice}) @ ${Util.fmtMoney(price)}`,
      disabled: state.commodities.spice <= 0,
      fn: () => { const v = state.commodities.spice*price; state.cash += v; state.commodities.spice = 0; toast(`Sold for ${Util.fmtMoney(v)}`); refreshBuildingModal(); autosave(); }},
    { label: 'Decode the tablet (Int 6)', disabled: state.stats.int < 6 || (state.quests['q_relic']?.stage !== 2),
      fn: () => { const q = state.quests['q_relic']; q.stage = 3; markQuestDone('q_relic'); toast('Tablet decoded!'); refreshBuildingModal(); autosave(); }},
  ];
}

/* ---------- Arcade / Casino / Racetrack ---------- */

function arcadeActions() {
  return [
    { label: 'Play arcade game', meta: '-$5 · prize varies',
      disabled: state.cash < 5 || state.stats.en < 5,
      fn: () => {
        state.cash -= 5; state.stats.en -= 5; advanceTime(15);
        const skill = state.stats.int / 30 + 0.3;
        if (Math.random() < skill) {
          const win = 15 + Util.randi(0, 30);
          state.cash += win;
          toast(`HIGH SCORE — won ${Util.fmtMoney(win)}`);
          const q = state.quests['q_glitch'];
          if (q && q.stage === 1) { q.vars.wins = (q.vars.wins||0)+1; if (q.vars.wins >= 3) { q.stage = 2; toast('Glitch quest progressed'); } }
        } else toast('Game over — no payout');
        refreshBuildingModal(); autosave();
      }},
    { label: 'Hack rooftop terminal (Int 9)', disabled: state.stats.int < 9 || (state.quests['q_glitch']?.stage !== 2),
      fn: () => {
        const q = state.quests['q_glitch'];
        q.stage = 3; markQuestDone('q_glitch'); toast('You broke the system');
        refreshBuildingModal(); autosave();
      }},
  ];
}

function casinoActions() {
  return [
    { label: 'Slots — $10 spin', disabled: state.cash < 10,
      fn: () => { state.cash -= 10; openSlots(10); }},
    { label: 'Slots — $100 spin', disabled: state.cash < 100,
      fn: () => { state.cash -= 100; openSlots(100); }},
    { label: 'Blackjack — $50 min', disabled: state.cash < 50,
      fn: () => startBlackjack(50)},
    { label: 'High-roller blackjack — $500', disabled: state.cash < 500,
      fn: () => startBlackjack(500)},
  ];
}

function racetrackActions() {
  return [
    { label: 'Bet $25 on a camel', disabled: state.cash < 25,
      fn: () => betCamel(25)},
    { label: 'Bet $250 on a camel', disabled: state.cash < 250,
      fn: () => betCamel(250)},
    { label: 'Bet $1,000 on a camel', disabled: state.cash < 1000,
      fn: () => betCamel(1000)},
  ];
}

function betCamel(amount) {
  state.cash -= amount;
  advanceTime(60);
  // 6 camels, payout 5x
  const win = Math.random() < (1/6);
  if (win) { state.cash += amount * 5; toast(`Your camel WON! +${Util.fmtMoney(amount*5)}`); }
  else toast('Camel finished last. Tough break.');
  refreshBuildingModal(); autosave();
}

/* ---------- Dig site / Shrine / Lighthouse / Museum / Library / Parliament / Dojo ---------- */

function digActions() {
  return [
    { label: 'Excavate (Str 3 + Int 3)', meta: '-30 EN · 4h · chance of artifact',
      disabled: state.stats.str < 3 || state.stats.int < 3 || state.stats.en < 30,
      fn: () => {
        state.stats.en -= 30; advanceTime(240); gainRep('dunes', 1);
        const q = state.quests['q_relic'] || (state.quests['q_relic'] = { stage:0, vars:{ digs:0 }});
        q.vars.digs = (q.vars.digs||0) + 1;
        if (q.stage === 0 && state.stats.str >= 4 && state.stats.int >= 4) q.stage = 1;
        if (q.stage === 1 && q.vars.digs >= 5) { q.stage = 2; toast('Relic quest: tablet found'); }
        // chance of finding city artifact
        if (!state.artifacts.dunes && state.stats.int >= 6 && Math.random() < 0.18) {
          state.artifacts.dunes = true;
          toast(`Found ${ARTIFACT_NAMES.dunes}!`);
          checkArtifacts();
        } else if (Math.random() < 0.4) {
          state.commodities.gems += 1; toast('Dug up a gem');
        } else {
          toast('Just sand and bones');
        }
        refreshBuildingModal(); autosave();
      }},
  ];
}

function shrineActions() {
  return [
    { label: 'Meditate', meta: '-15 EN · +1 INT chance · 2h',
      disabled: state.stats.en < 15,
      fn: () => { state.stats.en -= 15; advanceTime(120); if (Math.random() < 0.6) { state.stats.int = Math.min(20, state.stats.int+1); toast('+1 INT'); } else toast('Peaceful'); refreshBuildingModal(); autosave(); }},
    { label: 'Donate a gem', disabled: state.commodities.gems <= 0,
      fn: () => { state.commodities.gems -= 1; gainRep('mount', 5); toast('Gem accepted, reputation grows'); const q = state.quests['q_climb']; if (q && q.stage === 1) { q.stage = 2; } refreshBuildingModal(); autosave(); }},
    { label: 'Search the inner sanctum (Cha 7 + Int 7)', meta: 'Hidden things await',
      disabled: state.stats.cha < 7 || state.stats.int < 7 || state.artifacts.mount,
      fn: () => {
        state.artifacts.mount = true; toast(`Found ${ARTIFACT_NAMES.mount}`); checkArtifacts(); refreshBuildingModal(); autosave();
      }},
    { label: 'Survive the snowstorm fight', disabled: !(state.quests['q_climb']?.stage === 2),
      fn: () => startCombat({ name:'Yeti of Stickton', str: 7, hp: 110, prize: 300, onWin: () => { const q = state.quests['q_climb']; q.stage = 3; markQuestDone('q_climb'); }}),
    },
  ];
}

function lighthouseActions() {
  return [
    { label: 'Climb the lighthouse', meta: '-15 EN · 2h',
      disabled: state.stats.en < 15,
      fn: () => { state.stats.en -= 15; advanceTime(120); gainRep('port', 1); toast('You can see the whole coast'); refreshBuildingModal(); autosave(); }},
    { label: 'Fix the lantern (Int 5)',
      disabled: state.stats.int < 5,
      fn: () => { gainRep('port', 6); state.cash += 200; advanceTime(120); toast('Lighthouse repaired · +rep · +$200'); refreshBuildingModal(); autosave(); }},
    { label: 'Search the keeper\'s chest (Cha 6)',
      disabled: state.stats.cha < 6 || state.artifacts.port,
      fn: () => { state.artifacts.port = true; toast(`Found ${ARTIFACT_NAMES.port}`); checkArtifacts(); refreshBuildingModal(); autosave(); }},
  ];
}

function museumActions() {
  return [
    { label: 'Tour the museum', meta: '-$10 · +0.5 INT chance',
      disabled: state.cash < 10,
      fn: () => { state.cash -= 10; advanceTime(60); if (Math.random() < 0.5) { state.stats.int = Math.min(20, state.stats.int+1); toast('+1 INT'); } else toast('Inspired'); refreshBuildingModal(); autosave(); }},
    { label: 'Donate the First Pencil', disabled: !state.artifacts.stickville,
      fn: () => { state.artifacts.stickville_donated = true; gainRep('holm', 8); state.cash += 800; toast('Donation accepted'); refreshBuildingModal(); autosave(); }},
  ];
}

function libraryActions() {
  return [
    { label: 'Read for 2 hours', meta: '+1 INT chance · -10 EN',
      disabled: state.stats.en < 10,
      fn: () => {
        state.stats.en -= 10; advanceTime(120);
        const q = state.quests['q_scholar'] || (state.quests['q_scholar'] = { stage:0, vars:{ reads:0 }});
        if (q.stage === 0 && state.edu.classesPassed >= 5) q.stage = 1;
        if (q.stage === 1) { q.vars.reads = (q.vars.reads||0)+1; if (q.vars.reads >= 3) { q.stage = 2; toast('Scholar: thesis ready'); } }
        if (Math.random() < 0.5) { state.stats.int = Math.min(20, state.stats.int+1); toast('+1 INT'); } else toast('Pages turned');
        refreshBuildingModal(); autosave();
      }},
    { label: 'Search ancient archives (Int 8)', disabled: state.stats.int < 8 || state.artifacts.holm,
      fn: () => { state.artifacts.holm = true; toast(`Found ${ARTIFACT_NAMES.holm}`); checkArtifacts(); refreshBuildingModal(); autosave(); }},
  ];
}

function parliamentActions() {
  return [
    { label: 'Watch a session', meta: 'Free · +rep · 2h',
      fn: () => { advanceTime(120); gainRep('holm', 2); toast('Watched the politicians argue'); refreshBuildingModal(); autosave(); }},
    { label: 'Present your thesis (Int 10)', disabled: !(state.quests['q_scholar']?.stage === 2),
      fn: () => { const q = state.quests['q_scholar']; if (state.stats.int >= 10) { q.stage = 3; markQuestDone('q_scholar'); state.cash += 1500; gainRep('holm', 15); toast('Thesis applauded · +$1,500'); } else toast('They were not convinced'); refreshBuildingModal(); autosave(); }},
  ];
}

function dojoActions() {
  return [
    { label: 'Train martial arts', meta: '-30 EN · +1 STR chance · 2h',
      disabled: state.stats.en < 30,
      fn: () => { state.stats.en -= 30; advanceTime(120); if (Math.random() < 0.6) { state.stats.str = Math.min(20, state.stats.str+1); toast('+1 STR'); } else toast('Hard practice'); refreshBuildingModal(); autosave(); }},
    { label: 'Underground tournament (Str 8)', meta: 'Prize: $1,500',
      disabled: state.stats.str < 8 || state.stats.en < 30,
      fn: () => startCombat({ name:'Tournament Champion', str: 12, hp: 180, prize: 1500 }),
    },
    { label: 'Search the dojo basement (Cha 5)', disabled: state.stats.cha < 5 || state.artifacts.neo,
      fn: () => { state.artifacts.neo = true; toast(`Found ${ARTIFACT_NAMES.neo}`); checkArtifacts(); refreshBuildingModal(); autosave(); }},
  ];
}

/* ---------- Stickville-only first artifact ---------- */

function homePushArtifact() {
  // Stickville artifact is found once you reach Day 5 + Int 3 by checking your closet
  // Added as an extra action under home for stickville
}

/* ============================================================
   QUEST LOGIC HELPERS
   ============================================================ */

function checkLocalQuests() {
  // Stickville McSticks job + bank + alley fight
  const q = state.quests['q_burgerrun'] || (state.quests['q_burgerrun'] = { stage: 0 });
  if (q.stage === 0 && state.jobs.mcsticks && state.jobs.mcsticks.level >= 1) { q.stage = 1; toast('Burger quest: promoted'); }
  if (q.stage === 1 && state.bank >= 1000) { q.stage = 2; toast('Burger quest: $1k saved — fight a thug at the club'); }
  // Stage 2 completion happens in combat win logic.
  // First Pencil: in Stickville home with int >= 3 and day >= 3 we give a passive find
  if (state.cityId === 'stickville' && !state.artifacts.stickville && state.day >= 3 && state.stats.int >= 3) {
    state.artifacts.stickville = true;
    toast(`Found ${ARTIFACT_NAMES.stickville} in your closet!`);
    checkArtifacts();
  }
}

function markQuestDone(id) {
  // Side quests are tracked stage-based; we mark a flag on completion
  const q = state.quests[id]; if (!q) return;
  q.done = true;
}

function checkArtifacts() {
  const need = ['stickville','port','mount','neo','dunes','holm'];
  if (need.every(c => state.artifacts[c])) {
    toast('All six artifacts collected — legend awaits!');
  }
}

/* ============================================================
   COMBAT
   ============================================================ */

let combat = null;

function startCombat(cfg) {
  combat = {
    enemyName: cfg.name,
    enemyStr: cfg.str,
    enemyHp: cfg.hp, enemyHpMax: cfg.hp,
    prize: cfg.prize,
    onWin: cfg.onWin || null,
    isSpar: !!cfg.isSpar,
    log: [`A ${cfg.name} faces you down.`],
  };
  document.getElementById('miniTitle').textContent = `Fight: ${cfg.name}`;
  renderCombat();
  openModal('miniModal');
}

function renderCombat() {
  const body = document.getElementById('miniBody');
  const c = combat;
  const playerHpPct = state.stats.hp / state.stats.hpMax * 100;
  const enemyHpPct  = c.enemyHp / c.enemyHpMax * 100;
  body.innerHTML = `
    <div class="mini-combat">
      <div class="combat-line">
        <span class="name">${state.name}</span>
        <div class="hp"><div style="width:${playerHpPct}%"></div></div>
        <span>${Math.round(state.stats.hp)} / ${state.stats.hpMax}</span>
      </div>
      <div class="combat-line">
        <span class="name">${c.enemyName} (Str ${c.enemyStr})</span>
        <div class="hp"><div style="width:${enemyHpPct}%"></div></div>
        <span>${Math.round(c.enemyHp)} / ${c.enemyHpMax}</span>
      </div>
      <div class="combat-log" id="combatLog">${c.log.map(l => `<div>${l}</div>`).join('')}</div>
      <div class="combat-actions">
        <button data-act="punch">Punch</button>
        <button data-act="heavy">Heavy hit (-15 EN)</button>
        <button class="alt" data-act="dodge">Dodge</button>
        <button class="alt" data-act="flee">Flee</button>
      </div>
    </div>`;
  body.querySelectorAll('button').forEach(btn => btn.addEventListener('click', () => combatAct(btn.dataset.act)));
  const log = body.querySelector('#combatLog'); log.scrollTop = log.scrollHeight;
}

function combatAct(act) {
  if (!combat) return;
  const c = combat;
  let pDmg = 0;
  let dodge = false;
  if (act === 'punch') {
    pDmg = Util.randi(state.stats.str + 2, state.stats.str + 6);
    c.log.push(`You swing — ${pDmg} damage.`);
  } else if (act === 'heavy') {
    if (state.stats.en < 15) { c.log.push('Too tired for a heavy.'); renderCombat(); return; }
    state.stats.en -= 15;
    pDmg = Util.randi(state.stats.str + 5, state.stats.str + 14);
    c.log.push(`HEAVY HIT! ${pDmg} damage.`);
  } else if (act === 'dodge') {
    dodge = true;
    c.log.push('You take a defensive stance.');
  } else if (act === 'flee') {
    c.log.push('You flee. -10 rep.');
    gainRep(state.cityId, -2);
    combat = null; closeModal('miniModal'); updateHUD(); autosave();
    return;
  }
  c.enemyHp -= pDmg;
  if (c.enemyHp <= 0) {
    c.log.push(`You defeated ${c.enemyName}! +${Util.fmtMoney(c.prize)}`);
    state.cash += c.prize;
    gainRep(state.cityId, 2);
    if (c.onWin) c.onWin();
    if (c.isSpar) { state.stats.str = Math.min(20, state.stats.str + 1); }
    // local quest
    const q = state.quests['q_burgerrun'];
    if (q && q.stage === 2) { q.stage = 3; markQuestDone('q_burgerrun'); toast('Burger quest complete'); }
    renderCombat();
    setTimeout(() => { combat = null; closeModal('miniModal'); updateHUD(); autosave(); }, 800);
    return;
  }
  // enemy turn
  let eDmg = Util.randi(c.enemyStr, c.enemyStr + 6);
  if (dodge) eDmg = Math.max(0, eDmg - state.stats.str);
  state.stats.hp -= eDmg;
  c.log.push(`${c.enemyName} hits — ${eDmg} damage.`);
  if (state.stats.hp <= 0) {
    state.stats.hp = 1;
    state.cash = Math.max(0, state.cash - 50);
    c.log.push(`You black out and lose $50.`);
    gainRep(state.cityId, -3);
    renderCombat();
    setTimeout(() => { combat = null; closeModal('miniModal'); updateHUD(); autosave(); }, 800);
    return;
  }
  renderCombat();
  updateHUD();
}

/* ============================================================
   SLOTS / BLACKJACK MINI-GAMES
   ============================================================ */

function openSlots(bet) {
  const symbols = ['🍒','🍋','🔔','⭐','💎','7️⃣'];
  const reels = [Util.pick(symbols), Util.pick(symbols), Util.pick(symbols)];
  let payout = 0;
  if (reels[0] === reels[1] && reels[1] === reels[2]) {
    if (reels[0] === '7️⃣') payout = bet * 50;
    else if (reels[0] === '💎') payout = bet * 20;
    else payout = bet * 10;
  } else if (reels[0] === reels[1] || reels[1] === reels[2]) {
    payout = bet * 2;
  }
  state.cash += payout;
  document.getElementById('miniTitle').textContent = 'Slots';
  document.getElementById('miniBody').innerHTML = `
    <div class="slots-row">
      ${reels.map(r => `<div class="slots-cell">${r}</div>`).join('')}
    </div>
    <p style="text-align:center; font-weight:700;">
      ${payout > 0 ? `WIN ${Util.fmtMoney(payout)}!` : 'No win — try again.'}
    </p>
    <div class="combat-actions" style="justify-content:center;">
      <button data-act="again">Spin again (${Util.fmtMoney(bet)})</button>
      <button class="alt" data-act="leave">Leave</button>
    </div>`;
  document.getElementById('miniBody').querySelector('[data-act="again"]').addEventListener('click', () => {
    if (state.cash < bet) { toast('Not enough cash'); return; }
    state.cash -= bet; openSlots(bet);
  });
  document.getElementById('miniBody').querySelector('[data-act="leave"]').addEventListener('click', () => {
    closeModal('miniModal'); updateHUD(); autosave();
  });
  openModal('miniModal');
  updateHUD(); autosave();
}

let bj = null;

function bjDraw() { return Util.randi(1, 13); }
function bjValue(hand) {
  let v = 0, aces = 0;
  for (const c of hand) {
    if (c === 1) { aces++; v += 11; }
    else if (c >= 10) v += 10;
    else v += c;
  }
  while (v > 21 && aces > 0) { v -= 10; aces--; }
  return v;
}
function bjLabel(c) { return ({1:'A',11:'J',12:'Q',13:'K'})[c] || c; }

function startBlackjack(bet) {
  if (state.cash < bet) { toast('Not enough cash'); return; }
  state.cash -= bet;
  bj = { bet, player:[bjDraw(),bjDraw()], dealer:[bjDraw(),bjDraw()], over:false };
  document.getElementById('miniTitle').textContent = `Blackjack — ${Util.fmtMoney(bet)}`;
  renderBJ();
  openModal('miniModal');
  updateHUD();
}
function renderBJ() {
  const dealerShown = bj.over ? bj.dealer : [bj.dealer[0]];
  const html = `
    <div class="bj-table">
      <div>
        <h4>Dealer (${bj.over ? bjValue(bj.dealer) : '?'})</h4>
        <div class="bj-hand">${dealerShown.map(c => `<div class="bj-card">${bjLabel(c)}</div>`).join('')} ${!bj.over ? '<div class="bj-card">?</div>' : ''}</div>
      </div>
      <div>
        <h4>You (${bjValue(bj.player)})</h4>
        <div class="bj-hand">${bj.player.map(c => `<div class="bj-card">${bjLabel(c)}</div>`).join('')}</div>
      </div>
      <div class="combat-actions">
        ${!bj.over ? `<button data-act="hit">Hit</button> <button class="alt" data-act="stand">Stand</button>` : ''}
        ${bj.over ? `<button data-act="leave">Leave</button>` : ''}
      </div>
      ${bj.over ? `<p style="text-align:center; font-weight:700;">${bj.result}</p>` : ''}
    </div>`;
  const body = document.getElementById('miniBody');
  body.innerHTML = html;
  body.querySelectorAll('button').forEach(btn => btn.addEventListener('click', () => {
    const a = btn.dataset.act;
    if (a === 'hit') { bj.player.push(bjDraw()); if (bjValue(bj.player) > 21) bjFinish(); else renderBJ(); }
    else if (a === 'stand') { while (bjValue(bj.dealer) < 17) bj.dealer.push(bjDraw()); bjFinish(); }
    else if (a === 'leave') { closeModal('miniModal'); bj = null; updateHUD(); autosave(); }
  }));
}
function bjFinish() {
  bj.over = true;
  const p = bjValue(bj.player), d = bjValue(bj.dealer);
  let result;
  if (p > 21) { result = `Bust. -${Util.fmtMoney(bj.bet)}`; }
  else if (d > 21 || p > d) { state.cash += bj.bet * 2; result = `Win! +${Util.fmtMoney(bj.bet*2)}`; }
  else if (p === d) { state.cash += bj.bet; result = `Push.`; }
  else { result = `Lose. -${Util.fmtMoney(bj.bet)}`; }
  bj.result = result;
  renderBJ();
  updateHUD();
}

/* ============================================================
   11. BUS / TRAVEL
   ============================================================ */

function openMap() {
  const list = document.getElementById('cityList');
  list.innerHTML = '';
  for (const cid of Object.keys(CITIES)) {
    const city = CITIES[cid];
    const fare = computeFare(cid);
    const isCurrent = cid === state.cityId;
    const div = document.createElement('div');
    div.className = 'city-card' + (isCurrent ? ' current' : '');
    div.innerHTML = `
      <span class="name">${city.name}</span>
      <span class="biome">${city.biome}</span>
      <span class="fare">${isCurrent ? 'You are here' : `Fare: ${Util.fmtMoney(fare)} · ~${travelHours(cid)}h`}</span>
      ${isCurrent ? '' : `<button class="btn-primary">Take the bus</button>`}`;
    if (!isCurrent) {
      div.querySelector('button').addEventListener('click', () => travelTo(cid, fare));
    }
    list.appendChild(div);
  }
  openModal('mapModal');
}

function computeFare(cid) {
  const base = BUS_FARES[cid];
  const cha = state.stats.cha;
  const discount = Math.min(0.6, cha * 0.05);
  const vMul = VEHICLES[state.vehicle]?.fareMul ?? 1;
  return Math.max(5, Math.round(base * (1 - discount) * vMul));
}
function travelHours(cid) {
  const distance = { stickville: 1, port: 2, mount: 3, neo: 3, dunes: 4, holm: 5 };
  return distance[cid] || 2;
}

function travelTo(cid, fare) {
  if (state.cash < fare) { toast('Not enough cash for the fare'); return; }
  state.cash -= fare;
  advanceTime(travelHours(cid) * 60);
  state.stats.en -= 10;
  state.cityId = cid;
  state.pos = { ...CITIES[cid].spawn };
  closeModal('mapModal');
  toast(`Arrived in ${CITIES[cid].name}`);
  updateHUD(); autosave();
}

/* ============================================================
   12. UI WIRING — building modal + others
   ============================================================ */

let activeBuilding = null;

function openBuilding(b) {
  activeBuilding = b;
  if (b && b.type) checkDeliveryAt(b);
  refreshBuildingModal();
  openModal('buildingModal');
}
function refreshBuildingModal() {
  if (!activeBuilding) return;
  const b = activeBuilding;
  // refresh state-displayed bits
  const city = CITIES[state.cityId];
  document.getElementById('bldTitle').textContent = b.label;
  const desc = describeBuilding(b);
  document.getElementById('bldDesc').textContent = desc;
  const acts = actionsForBuilding(b);
  const wrap = document.getElementById('bldActions');
  wrap.innerHTML = '';
  for (const a of acts) {
    const btn = document.createElement('button');
    btn.className = 'action';
    btn.disabled = !!a.disabled;
    btn.innerHTML = `<span>${a.label}${a.req ? `<span class="req">${a.req}</span>` : ''}</span>${a.meta ? `<span class="meta">${a.meta}</span>` : ''}`;
    btn.addEventListener('click', () => a.fn());
    wrap.appendChild(btn);
  }
  // extra context
  const extra = document.getElementById('bldExtra');
  extra.innerHTML = '';
  if (b.type === 'exchange') {
    const panel = document.createElement('div'); panel.className = 'panel';
    panel.innerHTML = `<h4>Today's commodity prices</h4>` + ['fish','lumber','ore','gems','chips','spice'].map(c => `<div>${c}: ${Util.fmtMoney(getCommodityPrice(c))}</div>`).join('');
    extra.appendChild(panel);
  }
  if (b.type === 'cityhall') {
    const panel = document.createElement('div'); panel.className = 'panel';
    panel.innerHTML = `<h4>City reputation</h4><div>${state.rep[state.cityId] || 0}</div>`;
    extra.appendChild(panel);
  }
  if (b.type === 'home') {
    const panel = document.createElement('div'); panel.className = 'panel';
    const tier = state.properties[state.cityId] || 0;
    const names = HOUSING_TIERS.map(h => h.name);
    panel.innerHTML = `<h4>Property in ${city.name}</h4><div>${names[tier]}</div>`;
    extra.appendChild(panel);
  }
  updateHUD();
}

function describeBuilding(b) {
  const desc = {
    mcsticks:   'The smell of grease never leaves your clothes.',
    newlines:   'A fluorescent-lit office. Spreadsheets eternal.',
    uos:        'Lecture halls and overpriced textbooks.',
    gym:        'Iron, sweat, and questionable music.',
    club:       'Loud bass, bright lights, dubious life decisions.',
    bank:       'Marble counters and judgmental tellers.',
    store:      'Snacks, smokes, and lottery dreams.',
    pawn:       'A glass case full of forgotten treasures.',
    liquor:     'Choices for every stage of regret.',
    home:       'Your humble abode — for now.',
    busstop:    'Greyhog buses depart for distant cities.',
    cityhall:   'Where local democracy is made and unmade.',
    docks:      'Wooden planks creak under crates of fish.',
    lumber:     'Sawdust hangs in the salt air.',
    exchange:   'Traders shout numbers nobody seems to write down.',
    lighthouse: 'Tall, lonely, full of stairs.',
    tavern:     'Salty types nursing salty drinks.',
    mine:       'A long, dark hole into the mountain.',
    gemshop:    'Tiny tools, tinier glasses, gigantic prices.',
    shrine:     'Wind chimes and prayer flags. Quiet.',
    lodge:      'Boots, parkas, and questionable trail mix.',
    tech:       'Glass towers, free snacks, NDA forests.',
    arcade:     'Coin tokens and 32-bit nostalgia.',
    noodle:     'Steam, neon, and the slurp of late night.',
    dojo:       'Chalk dust and the slap of bare feet on mat.',
    dig:        'Tents over a grid of carefully dug squares.',
    casino:     'No clocks, no windows, no mercy.',
    racetrack:  'Camels start lazy and finish absurd.',
    spice:      'Heat, color, and aromas that travel.',
    library:    'Stacks taller than your bus.',
    parliament: 'A round chamber full of long speeches.',
    museum:     'Glass cases and helpful little plaques.',
    cafe:       'Pastries on tiny plates, big foam art.',
  };
  return desc[b.type] || '';
}

/* ---------- Sheet modal ---------- */

function openSheet() {
  const s = state.stats;
  const props = HOUSING_TIERS.map(h => h.name);
  const propsRows = Object.keys(CITIES).map(c => `
    <div class="row"><span>${CITIES[c].name}</span><b>${props[state.properties[c] || 0]}</b></div>`).join('');
  const repsRows = Object.keys(CITIES).map(c => `
    <div class="row"><span>${CITIES[c].name}</span><b>${state.rep[c] || 0}${state.mayors[c] ? ' · MAYOR' : ''}</b></div>`).join('');
  const jobsRows = Object.entries(state.jobs).map(([k, j]) => `
    <div class="row"><span>${k}</span><b>Lv ${j.level} · ${j.shifts || 0} shifts</b></div>`).join('') || '<div class="row"><span>None yet</span><b>—</b></div>';
  const commRows = Object.entries(state.commodities).filter(([k,v]) => v > 0).map(([k,v]) => `
    <div class="row"><span>${k}</span><b>${v}</b></div>`).join('') || '<div class="row"><span>Empty</span><b>—</b></div>';
  const artRows = ['stickville','port','mount','neo','dunes','holm'].map(c => `
    <div class="row"><span>${ARTIFACT_NAMES[c]}</span><b>${state.artifacts[c] ? '✔' : '—'}</b></div>`).join('');
  document.getElementById('sheetBody').innerHTML = `
    <div class="card">
      <h3>Stats</h3>
      <div class="row"><span>Charm</span><b>${s.cha}</b></div>
      <div class="row"><span>Strength</span><b>${s.str}</b></div>
      <div class="row"><span>Intelligence</span><b>${s.int}</b></div>
      <div class="row"><span>HP</span><b>${Math.round(s.hp)} / ${s.hpMax}</b></div>
      <div class="row"><span>Energy</span><b>${Math.round(s.en)} / ${s.enMax}</b></div>
      <div class="row"><span>Day</span><b>${state.day}</b></div>
      <div class="row"><span>Time</span><b>${Util.fmtTime(state.minutes)}</b></div>
      <div class="row"><span>Vehicle</span><b>${VEHICLES[state.vehicle].name}</b></div>
    </div>
    <div class="card">
      <h3>Money</h3>
      <div class="row"><span>Cash</span><b>${Util.fmtMoney(state.cash)}</b></div>
      <div class="row"><span>Bank</span><b>${Util.fmtMoney(state.bank)}</b></div>
      <div class="row"><span>Debt</span><b>${Util.fmtMoney(state.debt)}</b></div>
      <div class="row"><span>Net worth</span><b>${Util.fmtMoney(state.cash + state.bank - state.debt)}</b></div>
    </div>
    <div class="card"><h3>Jobs</h3>${jobsRows}</div>
    <div class="card"><h3>Commodities</h3>${commRows}</div>
    <div class="card"><h3>Properties</h3>${propsRows}</div>
    <div class="card"><h3>City reputation</h3>${repsRows}</div>
    <div class="card" style="grid-column: 1 / -1;"><h3>Artifacts</h3>${artRows}</div>`;
  openModal('sheetModal');
}

/* ---------- Quest modal ---------- */

function openQuests() {
  const out = [];
  // Mayor quests
  for (const cid of Object.keys(CITIES)) {
    const qid = 'mayor_' + cid;
    const q = state.quests[qid];
    const isMayor = !!state.mayors[cid];
    const stage = q ? q.stage : -1;
    const steps = MAYOR_STAGES.map((s, i) => {
      let cls = '';
      if (isMayor || (q && q.stage > i) ) cls = 'done';
      else if (q && q.stage === i) cls = 'current';
      return `<div class="step ${cls}">${s.label}</div>`;
    }).join('');
    out.push(`
      <div class="quest ${isMayor ? 'done' : ''}">
        <h3>Become Mayor of ${CITIES[cid].name}</h3>
        <div class="where">${CITIES[cid].name} · City Hall</div>
        ${steps}
      </div>`);
  }
  // Local side quests
  for (const cid of Object.keys(LOCAL_QUESTS)) {
    const def = LOCAL_QUESTS[cid];
    const q = state.quests[def.id];
    const stage = q ? q.stage : -1;
    const isDone = !!q?.done;
    const steps = def.steps.map((s, i) => {
      let cls = '';
      if (isDone || (q && q.stage > i)) cls = 'done';
      else if (q && q.stage === i) cls = 'current';
      return `<div class="step ${cls}">${s}</div>`;
    }).join('');
    out.push(`
      <div class="quest ${isDone ? 'done' : ''}">
        <h3>${def.name}</h3>
        <div class="where">${def.where}</div>
        ${steps}
      </div>`);
  }
  // Artifact collection
  const artSteps = ['stickville','port','mount','neo','dunes','holm'].map(c => `
    <div class="step ${state.artifacts[c] ? 'done' : ''}">${ARTIFACT_NAMES[c]} (${CITIES[c].name})</div>`).join('');
  out.push(`
    <div class="quest ${['stickville','port','mount','neo','dunes','holm'].every(c => state.artifacts[c]) ? 'done' : ''}">
      <h3>The Six Lost Artifacts</h3>
      <div class="where">All cities</div>
      ${artSteps}
    </div>`);
  document.getElementById('questBody').innerHTML = out.join('');
  openModal('questModal');
}

/* ---------- Menu modal ---------- */

function openMenu() { openModal('menuModal'); }

function exportSave() {
  const txt = JSON.stringify(state);
  navigator.clipboard?.writeText(txt).catch(()=>{});
  // also dump in alert as fallback
  prompt('Save copied to clipboard. You can also copy it from here:', txt);
}
function importSave() {
  const txt = prompt('Paste a previously exported save JSON:');
  if (!txt) return;
  try {
    const obj = JSON.parse(txt);
    if (!obj.stats || !obj.cityId) throw new Error('bad save');
    state = obj;
    Save.write(state);
    toast('Save imported');
    updateHUD();
  } catch(e) {
    toast('Invalid save');
  }
}

/* ============================================================
   13. BOOT, AUTOSAVE, MAIN LOOP
   ============================================================ */

function autosave() {
  state.timestamp = Date.now();
  Save.write(state);
}

function startGame(s) {
  state = s;
  document.getElementById('bootScreen').hidden = true;
  document.getElementById('gameRoot').hidden = false;
  updateHUD();
}

function newGame(name) {
  startGame(makeFreshState(name || 'Stick'));
  toast(`Welcome, ${state.name}!`);
  autosave();
}

function continueGame() {
  const s = Save.read();
  if (!s) { toast('No save found'); return; }
  startGame(s);
  toast('Welcome back');
}

let lastT = 0;
function loop(t) {
  const dt = Math.min(0.05, (t - lastT) / 1000);
  lastT = t;
  if (state) {
    if (!isAnyModalOpen()) updateWorld(dt);
    render();
    updateHUD();
    // Esc key to close any modal
    if (Input.pressed('Escape')) {
      if (isAnyModalOpen()) closeAllModals();
    }
    if (Input.pressed('KeyM') && !isAnyModalOpen()) openMap();
    if (Input.pressed('KeyJ') && !isAnyModalOpen()) openQuests();
    if (Input.pressed('Tab') && !isAnyModalOpen()) openSheet();
    Input.endFrame();
  }
  requestAnimationFrame(loop);
}

/* ----- DOM hookup ----- */

document.getElementById('btnNewGame').addEventListener('click', () => {
  document.getElementById('newGamePanel').hidden = false;
  document.getElementById('inputName').focus();
});
document.getElementById('btnStart').addEventListener('click', () => {
  const name = document.getElementById('inputName').value.trim() || 'Stick';
  newGame(name);
});
document.getElementById('inputName').addEventListener('keydown', e => {
  if (e.key === 'Enter') document.getElementById('btnStart').click();
});
document.getElementById('btnContinue').addEventListener('click', continueGame);
document.getElementById('btnShowHelp').addEventListener('click', () => openModal('helpModal'));
document.getElementById('btnCloseHelp').addEventListener('click', () => closeModal('helpModal'));

document.getElementById('btnMap').addEventListener('click', openMap);
document.getElementById('btnQuests').addEventListener('click', openQuests);
document.getElementById('btnSheet').addEventListener('click', openSheet);
document.getElementById('btnMenu').addEventListener('click', openMenu);

document.getElementById('bldClose').addEventListener('click', () => { closeModal('buildingModal'); activeBuilding = null; });
document.getElementById('mapClose').addEventListener('click', () => closeModal('mapModal'));
document.getElementById('questClose').addEventListener('click', () => closeModal('questModal'));
document.getElementById('sheetClose').addEventListener('click', () => closeModal('sheetModal'));
document.getElementById('menuClose').addEventListener('click', () => closeModal('menuModal'));
document.getElementById('miniClose').addEventListener('click', () => { closeModal('miniModal'); combat = null; bj = null; updateHUD(); autosave(); });

document.querySelectorAll('#menuModal [data-act]').forEach(btn => {
  btn.addEventListener('click', () => {
    const act = btn.dataset.act;
    if (act === 'save') { autosave(); toast('Saved'); }
    else if (act === 'export') exportSave();
    else if (act === 'import') importSave();
    else if (act === 'help') { closeModal('menuModal'); openModal('helpModal'); }
    else if (act === 'reset') {
      if (confirm('Wipe save and start over?')) {
        Save.clear();
        location.reload();
      }
    }
  });
});

// Boot screen state
if (Save.has()) {
  document.getElementById('btnContinue').style.display = '';
} else {
  document.getElementById('btnContinue').disabled = true;
  document.getElementById('btnContinue').style.opacity = 0.5;
}

Input.init();
requestAnimationFrame(loop);

// Periodic autosave (every 20s of real time)
setInterval(() => { if (state) autosave(); }, 20000);
