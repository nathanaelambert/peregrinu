export type GameMode = "efficient" | "quick" | "adventurer";

export type TravelMedium = "land" | "sea";

export type PawnVisualState = "stagecoach" | "boat" | "house";

export type EntityDisplayMode = "hidden" | "highlighted" | "selected";

export interface WorldPolity {
  id: number;
  qid: string;
  name: string;
  colorGroupId: string;
  color: string;
  wikipediaUrl: string;
  summary: string;
  confidence: "verified" | "bootstrapped";
  firstJdn: number;
  lastJdn: number;
  eventIds: number[];
}

export interface AtomicRegion {
  id: number;
  slug: string;
  name: string;
  iso: string;
  qid: string | null;
  bbox: [number, number, number, number];
  label: [number, number];
  area: number;
  terrain: number;
  coastal: boolean;
  basin: number;
  /** Decoded MultiPolygon coordinates: [polyIdx][ringIdx][ptIdx] = [lng, lat] */
  polys: number[][][][];
}

export interface SharedArc {
  id: number;
  /** Left region ID (always >= 0) */
  left: number;
  /** Right region ID, or -1 if this arc is a coastline bordering water */
  right: number;
  isOpenOcean: boolean;
  coords: [number, number][];
}

export interface CanalRecord {
  id: number;
  slug: string;
  name: string;
  openEventId: number;
  openDate: string;
  openJdn: number;
  lat: number;
  lng: number;
  waypoints: [number, number][];
  widthKm: number;
  wikipediaUrl: string;
  landCuts: [number, number][];
}

export interface HistoricalEventV2 {
  id: number;
  date: string; // ISO 'YYYY-MM-DD'
  jdn: number;
  kind: string;
  title: string;
  summary: string;
  wikipediaUrl: string;
  wikidataQid: string | null;
  confidence: "verified" | "bootstrapped";
  canalId?: number;
  /** Flat pairs [regionId, toPolityId, ...] where -1 = stateless */
  transfers: number[];
}

export interface WorldCity {
  id: number;
  qid: string | null;
  name: string;
  wikipediaUrl: string;
  regionId: number;
  lat: number;
  lng: number;
  foundedJdn: number | null;
  pop: number;
  rank: number;
  isPort: boolean;
  basin: number;
  terrain: number;
  /** Historical city renames: [startJdn, endJdnOrNull, historicalName] */
  nameHistory?: [number, number | null, string][];
}

export interface SeaNavDataset {
  seaNodes: [number, number][];
  seaNodeClearance?: number[];
  /** [u, v, distKm, canalIdOrNull] */
  seaEdges: [number, number, number, number | null][];
  portLinks: Record<string, [number, number][]>;
  portHarbors: Record<string, [number, number]>;
}

export interface RawTopologyBundle {
  scale: number;
  origin: [number, number];
  regions: {
    id: number;
    slug: string;
    name: string;
    iso: string;
    qid: string | null;
    bbox: [number, number, number, number];
    label: [number, number];
    area: number;
    terrain: number;
    coastal: boolean;
    basin: number;
    polys: number[][][];
  }[];
  arcs: number[][];
  arcMeta: number[];
  adjacencies: number[];
}

export interface RawTimelineBundle {
  baselineDate: string;
  baselineJdn: number;
  endDate: string;
  endJdn: number;
  regionCount: number;
  baselineOwners: number[];
  canals: CanalRecord[];
  events: HistoricalEventV2[];
}

export interface RawMetaBundle {
  schemaVersion: number;
  baselineDate: string;
  baselineJdn: number;
  endDate: string;
  endJdn: number;
  polities: Record<string, WorldPolity>;
  cities: WorldCity[];
  terrainGrid: number[];
  seaNav: SeaNavDataset;
}

export interface CompactPathPoint {
  lat: number;
  lng: number;
  jdn: number;
  medium: TravelMedium;
  pawnState?: PawnVisualState;
  polityId: number;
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
  jdn: number;
  lat: number;
  lng: number;
  medium: TravelMedium;
  pawnState: PawnVisualState;
  polityId: number;
  cityId?: number;
  eventTitle?: string;
}

export interface PlayerRoundSubmission {
  playerId: string;
  playerName: string;
  playerColor: string;
  reachedDestination: boolean;
  lockedIn: boolean;
  submittedAt: number;
  yearsElapsed: number;
  daysElapsed: number;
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
  startJdn: number;
  bestPath: {
    yearsElapsed: number;
    daysElapsed: number;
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
  worldVersion?: string;
  currentRound: number; // 1..3
  totalRounds: number; // 3
  roundDurationSec: number;
  roundStartedAt: number | null;
  roundEndsAt: number | null;
  players: RoomPlayer[];
  rounds: RoundSpec[];
  submissions: Record<number, Record<string, PlayerRoundSubmission>>;
}

export type RoomServerPushEvent =
  | {
      type: "room_snapshot";
      room: RoomState;
      serverNow: number;
    }
  | {
      type: "player_joined" | "player_updated";
      player: RoomPlayer;
      players: RoomPlayer[];
      updatedAt: number;
      serverNow: number;
    }
  | {
      type: "mode_changed";
      mode: GameMode;
      roundDurationSec: number;
      updatedAt: number;
      serverNow: number;
    }
  | {
      type: "round_start" | "rematch";
      room: RoomState;
      serverNow: number;
    }
  | {
      type: "player_locked";
      roundNumber: number;
      submission: PlayerRoundSubmission;
      updatedAt: number;
      serverNow: number;
    }
  | {
      type: "round_end";
      room: RoomState;
      serverNow: number;
    }
  | {
      type: "pong";
      serverNow: number;
    };
