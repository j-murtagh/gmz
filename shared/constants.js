export const TICK_MS = 2000;
export const SNAPSHOT_EVERY = 30;
export const WORLD_RADIUS = 28;
export const HEX_SIZE = 1.0;

export const TERRAIN = {
  PLAINS: 'plains',
  HILLS: 'hills',
  CRYSTAL_FIELDS: 'crystal_fields',
  ORE_RIDGES: 'ore_ridges',
  BIOMASS_MARSH: 'biomass_marsh',
  IMPASSABLE: 'impassable',
  OBELISK: 'obelisk',
};

export const RESOURCE = {
  CRYSTAL: 'crystal',
  ORE: 'ore',
  BIOMASS: 'biomass',
  FLUX: 'flux',
};

export const TERRAIN_RESOURCE = {
  [TERRAIN.PLAINS]: null,
  [TERRAIN.HILLS]: RESOURCE.ORE,
  [TERRAIN.CRYSTAL_FIELDS]: RESOURCE.CRYSTAL,
  [TERRAIN.ORE_RIDGES]: RESOURCE.ORE,
  [TERRAIN.BIOMASS_MARSH]: RESOURCE.BIOMASS,
  [TERRAIN.IMPASSABLE]: null,
  [TERRAIN.OBELISK]: null,
};

export const TERRAIN_YIELD = {
  [TERRAIN.CRYSTAL_FIELDS]: 4,
  [TERRAIN.ORE_RIDGES]: 5,
  [TERRAIN.HILLS]: 3,
  [TERRAIN.BIOMASS_MARSH]: 4,
  [TERRAIN.PLAINS]: 2,
};

export const FACTION = {
  EMBER: 'EMBER',
  TIDE: 'TIDE',
  VERDANT: 'VERDANT',
};

export const FACTION_COLOR_HEX = {
  EMBER: '#ff5533',
  TIDE: '#33bbff',
  VERDANT: '#55ee88',
};

export const BUILDING = {
  EXTRACTOR: 'EXTRACTOR',
  WALL: 'WALL',
  DEPOT: 'DEPOT',
};

export const BUILDING_COST = {
  [BUILDING.EXTRACTOR]: { ore: 10, crystal: 5 },
  [BUILDING.WALL]: { ore: 20 },
  [BUILDING.DEPOT]: { ore: 15, biomass: 10 },
};

export const BUILDING_BUILD_TICKS = {
  [BUILDING.EXTRACTOR]: 3,
  [BUILDING.WALL]: 5,
  [BUILDING.DEPOT]: 4,
};

export const BUILDING_HP = {
  [BUILDING.EXTRACTOR]: 40,
  [BUILDING.WALL]: 100,
  [BUILDING.DEPOT]: 60,
};

export const CLAIM_COST = { ore: 5 };

export const UNIT = {
  DRONE: 'DRONE',
};

export const UNIT_COST = {
  [UNIT.DRONE]: { ore: 15, biomass: 5 },
};

export const DRONE_HP = 30;
export const DRONE_ATTACK = 10;
export const DRONE_MOVE_TICKS = 2;

export const WALL_BASE_HP = 100;
export const BASE_STORAGE = 300;
export const DEPOT_STORAGE_BONUS = 150;
export const EXTRACTOR_YIELD_BONUS = 2;

export const INTENT_RATE_LIMIT = 10;
export const NAME_MAX_LEN = 20;
export const NAME_PATTERN = /^[a-zA-Z0-9_\- ]{2,20}$/;

export const MARKET_PAIRS = [
  { base: RESOURCE.CRYSTAL, quote: RESOURCE.FLUX },
  { base: RESOURCE.ORE,     quote: RESOURCE.FLUX },
  { base: RESOURCE.BIOMASS, quote: RESOURCE.FLUX },
];

export const MIN_PRICE = 0.01;
export const MAX_PRICE = 9999;
export const MIN_QTY = 1;
export const MAX_QTY = 500;

export const SEASON_WIN_TICKS = 720;

export const FACTION_HOME = {
  EMBER:   { q: 22, r: 0 },
  TIDE:    { q: -11, r: -11 },
  VERDANT: { q: -11, r: 22 },
};

export const FACTION_HOME_RADIUS = 5;

export const STARTING_RESOURCES = {
  crystal: 30,
  ore: 50,
  biomass: 30,
  flux: 100,
};

export const LOOT_DROP_RATE = 0.4;

export const DAY_CYCLE_MS = 300000;

export const INTENT = {
  CLAIM:        'CLAIM',
  BUILD:        'BUILD',
  ATTACK:       'ATTACK',
  MARKET_ORDER: 'MARKET_ORDER',
  CANCEL_ORDER: 'CANCEL_ORDER',
  MOVE_UNIT:    'MOVE_UNIT',
  BUILD_UNIT:   'BUILD_UNIT',
  PING:         'PING',
};
