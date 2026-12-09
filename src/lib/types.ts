export type SeasonIndex = 0 | 1 | 2 | 3; // 0: Winter, 1: Spring, 2: Summer, 3: Fall

export type GameMode = "efficient" | "quick" | "adventurer";

export type TravelMedium = "land" | "sea";

export type PawnVisualState = "stagecoach" | "boat" | "house";

export type EntityDisplayMode = "hidden" | "highlighted" | "selected";

export interface HistoricalEventRecord {
  id: number;
  tick: number;
  year: number;
  season: SeasonIndex;
  title: string;
  summary: string;
  wikipediaUrl: string;
  countries: string[];
  kind?: "war" | "treaty" | "created" | "disappeared" | "border_change";
}

export interface KingdomMeta {
  id: string;
  name: string;
  color: string;
  overview: string;
  wikipediaUrl: string;
  /** Contiguous [startTick, endTick] intervals during which this country exists on the globe */
  lifespans: [number, number][];
  /** Event IDs (into meta.events) where this country appeared, disappeared, or changed borders */
  eventIds: number[];
}

export interface CityTimelineRun {
  /** Starting global tick index (inclusive) */
  s: number;
  /** Ending global tick index (inclusive) */
  e: number;
  /** Kingdom ID during [s, e] */
  k: string;
  /** Connected land enclave component ID during [s, e] */
  p: number;
}

export interface HistoricalCity {
  id: number;
  name: string;
  lat: number;
  lng: number;
  isPort: boolean;
  /** Ocean basin ID if isPort (0 = global ocean, -1 = landlocked) */
  basin: number;
  /** Importance rank 1 (world capital) .. 10 (local town) for progressive zoom label scaling */
  rank: number;
  /** Terrain difficulty multiplier at city location */
  terrain: number;
  /** Run-length encoded kingdom & enclave component ownership across all seasons */
  runs: CityTimelineRun[];
}

export interface TerritorySlice {
  /** Unique slice ID */
  id: number;
  /** Sovereign kingdom ID */
  kingdomId: string;
  /** Display territory name */
  territoryName: string;
  /** Start tick (inclusive) */
  startTick: number;
  /** End tick (inclusive) */
  endTick: number;
  /** MultiPolygon coordinates: [polyIdx][ringIdx][ptIdx][lng, lat] */
  rings: number[][][][];
  /** Bounding box [minLng, minLat, maxLng, maxLat] */
  bbox: [number, number, number, number];
  /** Representative interior label point [lng, lat] and approximate angular span */
  labelPt: [number, number];
  areaDeg2: number;
  /** Per-polygon metadata so individual enclaves can be framed/filtered */
  polyMeta?: {
    bbox: [number, number, number, number];
    labelPt: [number, number];
    areaDeg2: number;
    /** Internal land-only border polylines [lineIdx][ptIdx][lng, lat] (excludes coastline!) */
    internalBorders?: number[][][];
  }[];
}

export interface PhysicalLandPolygon {
  id: number;
  /** Start tick (0 normally, or 0..113 for pre-Panama-Canal isthmus plug) */
  startTick: number;
  endTick: number;
  rings: number[][][][];
  bbox: [number, number, number, number];
}

export interface PhysicalLandDataset {
  lands: PhysicalLandPolygon[];
  /** Smooth coastal foam band polygons right off the shoreline */
  foamPolys: number[][][][];
  /** Smooth concentric outer coastal ripple polylines [lineIdx][ptIdx][lng, lat] */
  rippleLines: number[][][];
}

export interface CompactPathPoint {
  lat: number;
  lng: number;
  tick: number;
  medium: TravelMedium;
  pawnState?: PawnVisualState;
  kingdomId: string;
  cityId?: number;
  event?: string;
}

export type ChronicleEventKind =
  | "arrival"
  | "settlement_end"
  | "country_switch";

export interface ChronicleEntry {
  kind?: ChronicleEventKind;
  text: string;
  tick: number;
  lat: number;
  lng: number;
  medium: TravelMedium;
  pawnState: PawnVisualState;
  kingdomId: string;
  cityId?: number;
}

export interface PlayerRoundSubmission {
  playerId: string;
  playerName: string;
  playerColor: string;
  reachedDestination: boolean;
  lockedIn: boolean;
  submittedAt: number;
  yearsElapsed: number;
  landKm: number;
  seaKm: number;
  totalPoints: number;
  path: CompactPathPoint[];
  summarySteps: string[];
  chronicle: ChronicleEntry[];
}

export interface RoundSpec {
  roundNumber: number; // 1, 2, 3
  startCityId: number;
  destCityId: number;
  startTick: number;
  bestPath: {
    yearsElapsed: number;
    landKm: number;
    seaKm: number;
    totalPoints: number;
    path: CompactPathPoint[];
    summarySteps: string[];
    chronicle: ChronicleEntry[];
  };
}

export type RoomStatus = "lobby" | "playing" | "reveal" | "finished";

export interface RoomPlayer {
  id: string;
  name: string;
  color: string;
  isHost: boolean;
  joinedAt: number;
  lastSeenAt: number;
  totalScore: number;
  roundScores: (number | null)[];
  readyForNext: boolean;
}

export interface RoomState {
  code: string;
  mode: GameMode;
  status: RoomStatus;
  createdAt: number;
  updatedAt: number;
  currentRound: number; // 1..3
  totalRounds: number; // 3
  roundDurationSec: number;
  roundStartedAt: number | null;
  roundEndsAt: number | null;
  players: RoomPlayer[];
  rounds: RoundSpec[];
  submissions: Record<number, Record<string, PlayerRoundSubmission>>;
}
