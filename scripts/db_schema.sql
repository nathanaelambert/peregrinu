-- Peregrinu Historical World Database Schema (SQLite 3.46+)
-- Pure calendar-date (ISO YYYY-MM-DD + JDN) atomic-region & event-sourced model
-- Supports 1789-present initially and scales cleanly back to 0 AD (and BCE via signed JDN)

PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

-- Color lineages shared by successor polities (e.g. Russian Empire -> USSR -> Russia)
CREATE TABLE IF NOT EXISTS color_groups (
  id         TEXT PRIMARY KEY,
  color_hex  TEXT NOT NULL UNIQUE
);

-- Distinct historical polities rooted in Wikidata QIDs & Wikipedia articles
CREATE TABLE IF NOT EXISTS polities (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  wikidata_qid   TEXT NOT NULL UNIQUE,
  name           TEXT NOT NULL,
  color_group_id TEXT NOT NULL REFERENCES color_groups(id),
  wikipedia_url  TEXT NOT NULL,
  summary        TEXT NOT NULL,
  gw_code        INTEGER,
  confidence     TEXT NOT NULL DEFAULT 'bootstrapped'
                 CHECK (confidence IN ('verified', 'bootstrapped'))
);

CREATE INDEX IF NOT EXISTS idx_polities_gw ON polities(gw_code);

-- Watertight, non-overlapping atomic land regions (~4,000-5,000 named provinces & historical splits)
CREATE TABLE IF NOT EXISTS regions (
  id              INTEGER PRIMARY KEY,
  slug            TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL,
  admin_iso       TEXT,
  wikidata_qid    TEXT,
  geom_wkb        BLOB NOT NULL,
  bbox_min_lng    REAL NOT NULL,
  bbox_min_lat    REAL NOT NULL,
  bbox_max_lng    REAL NOT NULL,
  bbox_max_lat    REAL NOT NULL,
  label_lng       REAL NOT NULL,
  label_lat       REAL NOT NULL,
  area_deg2       REAL NOT NULL,
  terrain_mult    REAL NOT NULL DEFAULT 1.0,
  is_coastal      INTEGER NOT NULL DEFAULT 0,
  ocean_basin_id  INTEGER NOT NULL DEFAULT -1
);

-- Shared topological arcs (each shared land border or coastline segment stored ONCE)
CREATE TABLE IF NOT EXISTS region_arcs (
  id              INTEGER PRIMARY KEY,
  left_region_id  INTEGER NOT NULL REFERENCES regions(id),
  right_region_id INTEGER REFERENCES regions(id), -- NULL = coastline (ocean/water)
  coords_json     TEXT NOT NULL,
  is_open_ocean   INTEGER NOT NULL DEFAULT 0      -- 1 if right_region_id IS NULL and borders global ocean
);

CREATE INDEX IF NOT EXISTS idx_arcs_left ON region_arcs(left_region_id);
CREATE INDEX IF NOT EXISTS idx_arcs_right ON region_arcs(right_region_id);

-- Static land adjacency graph between touching regions (edges may be toggled by canals)
CREATE TABLE IF NOT EXISTS region_adjacencies (
  region_a  INTEGER NOT NULL REFERENCES regions(id),
  region_b  INTEGER NOT NULL REFERENCES regions(id),
  dist_km   REAL NOT NULL,
  PRIMARY KEY (region_a, region_b)
);

-- Historical events (treaties, wars, occupations, independences, regime changes, canals)
CREATE TABLE IF NOT EXISTS historical_events (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  event_date      TEXT NOT NULL,  -- ISO 'YYYY-MM-DD'
  jdn             INTEGER NOT NULL,
  date_precision  TEXT NOT NULL DEFAULT 'day'
                  CHECK (date_precision IN ('day', 'month', 'year')),
  kind            TEXT NOT NULL
                  CHECK (kind IN (
                    'baseline', 'treaty', 'war', 'occupation', 'liberation',
                    'independence', 'annexation', 'dissolution', 'unification',
                    'regime_change', 'colonization', 'canal', 'border_adjustment'
                  )),
  title           TEXT NOT NULL,
  summary         TEXT NOT NULL,
  wikipedia_url   TEXT,
  wikidata_qid    TEXT,
  confidence      TEXT NOT NULL DEFAULT 'bootstrapped'
                  CHECK (confidence IN ('verified', 'bootstrapped'))
);

CREATE INDEX IF NOT EXISTS idx_events_jdn ON historical_events(jdn, id);

-- Countries are created, redrawn, and destroyed strictly by replaying these transfers
CREATE TABLE IF NOT EXISTS event_region_transfers (
  event_id      INTEGER NOT NULL REFERENCES historical_events(id) ON DELETE CASCADE,
  region_id     INTEGER NOT NULL REFERENCES regions(id),
  to_polity_id  INTEGER REFERENCES polities(id), -- NULL = stateless / unclaimed territory
  PRIMARY KEY (event_id, region_id)
);

CREATE INDEX IF NOT EXISTS idx_transfers_region ON event_region_transfers(region_id, event_id);
CREATE INDEX IF NOT EXISTS idx_transfers_polity ON event_region_transfers(to_polity_id, event_id);

-- First-class maritime canals linked to opening events
CREATE TABLE IF NOT EXISTS canals (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  slug           TEXT NOT NULL UNIQUE,
  name           TEXT NOT NULL,
  open_event_id  INTEGER NOT NULL REFERENCES historical_events(id),
  lat            REAL NOT NULL,
  lng            REAL NOT NULL,
  waypoints_json TEXT NOT NULL DEFAULT '[]',
  width_km       REAL NOT NULL DEFAULT 26.0,
  wikidata_qid   TEXT,
  wikipedia_url  TEXT
);

CREATE TABLE IF NOT EXISTS canal_land_cuts (
  canal_id  INTEGER NOT NULL REFERENCES canals(id) ON DELETE CASCADE,
  region_a  INTEGER NOT NULL REFERENCES regions(id),
  region_b  INTEGER NOT NULL REFERENCES regions(id),
  PRIMARY KEY (canal_id, region_a, region_b)
);

-- Cities rooted in Wikidata/Wikipedia, pinned to an atomic region_id
CREATE TABLE IF NOT EXISTS cities (
  id             INTEGER PRIMARY KEY,
  wikidata_qid   TEXT UNIQUE,
  name           TEXT NOT NULL,
  wikipedia_url  TEXT NOT NULL,
  region_id      INTEGER NOT NULL REFERENCES regions(id),
  lat            REAL NOT NULL,
  lng            REAL NOT NULL,
  founded_date   TEXT,
  founded_jdn    INTEGER,
  population     INTEGER NOT NULL DEFAULT 0,
  rank           INTEGER NOT NULL,
  is_port        INTEGER NOT NULL DEFAULT 0,
  ocean_basin_id INTEGER NOT NULL DEFAULT -1,
  terrain_mult   REAL NOT NULL DEFAULT 1.0,
  confidence     TEXT NOT NULL DEFAULT 'bootstrapped'
                 CHECK (confidence IN ('verified', 'bootstrapped'))
);

CREATE INDEX IF NOT EXISTS idx_cities_region ON cities(region_id);

-- Historical city names (e.g. Constantinople -> Istanbul, Leningrad -> Saint Petersburg)
CREATE TABLE IF NOT EXISTS city_names (
  city_id     INTEGER NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
  start_date  TEXT NOT NULL,
  start_jdn   INTEGER NOT NULL,
  end_date    TEXT,
  end_jdn     INTEGER,
  name        TEXT NOT NULL,
  PRIMARY KEY (city_id, start_jdn)
);

-- Maritime navigation graph & port links
CREATE TABLE IF NOT EXISTS sea_nodes (
  id             INTEGER PRIMARY KEY,
  lng            REAL NOT NULL,
  lat            REAL NOT NULL,
  clearance_km   REAL NOT NULL DEFAULT 150.0
);

CREATE TABLE IF NOT EXISTS sea_edges (
  u         INTEGER NOT NULL REFERENCES sea_nodes(id),
  v         INTEGER NOT NULL REFERENCES sea_nodes(id),
  dist_km   REAL NOT NULL,
  canal_id  INTEGER REFERENCES canals(id), -- NULL = always open ocean/strait
  PRIMARY KEY (u, v)
);

CREATE TABLE IF NOT EXISTS port_links (
  city_id      INTEGER NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
  sea_node_id  INTEGER NOT NULL REFERENCES sea_nodes(id),
  dist_km      REAL NOT NULL,
  harbor_lat   REAL NOT NULL,
  harbor_lng   REAL NOT NULL,
  PRIMARY KEY (city_id, sea_node_id)
);

-- Automated ground-truth historical assertions verified against Wikipedia/Wikidata
CREATE TABLE IF NOT EXISTS fact_assertions (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  city_name           TEXT NOT NULL,
  city_id             INTEGER REFERENCES cities(id),
  check_date          TEXT NOT NULL,
  check_jdn           INTEGER NOT NULL,
  expected_polity_qid TEXT, -- NULL means stateless/unclaimed
  source_url          TEXT NOT NULL,
  note                TEXT NOT NULL
);

-- Key-value metadata (baseline date, terrain grid, schema version)
CREATE TABLE IF NOT EXISTS metadata (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);
