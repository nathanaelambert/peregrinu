"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  BookOpen,
  Calendar,
  CheckCircle2,
  Flag,
  LogOut,
  Map as MapIcon,
  Minus,
  Mountain,
  Play,
  Plus,
  RotateCcw,
  Timer,
  Undo2,
  Waves,
  X,
} from "lucide-react";
import CityInfoPopup from "./CityInfoPopup";
import CountryInfoPopup from "./CountryInfoPopup";
import Globe3D, {
  CountryVisibilityMode,
  FloatingGlobeEvent,
  LivePawnSync,
  RenderedPathLine,
} from "./Globe3D";
import LobbyOverlay from "./LobbyOverlay";
import MainController, {
  ControllerPlayerMode,
  HelmVector,
  ReplayPlaybackState,
  RevealSlotInfo,
} from "./MainController";
import RevealOverlay from "./RevealOverlay";
import { normalizeChronicleEntries } from "@/lib/chronicleFormat";
import { loadClientWorld, LoadedClientWorld } from "@/lib/clientDataLoader";
import { pickRandomNickname } from "@/lib/nicknames";
import {
  daysToTimePoints,
  daysToYears,
  formatAtlasDate,
  getCityDisplayName,
  haversineKm,
  initialBearingRad,
  isoToJdn,
  landPointsPerKm,
  seaPointsPerKm,
  stepLatLng,
} from "@/lib/geography";
import {
  ChronicleEntry,
  CompactPathPoint,
  GameMode,
  PawnVisualState,
  PlayerRoundSubmission,
  RoomServerPushEvent,
  RoomState,
  TravelMedium,
  WorldCity,
} from "@/lib/types";
import { SettleEventCandidate, WorldModel } from "@/lib/worldModel";

type InspectSelection =
  | { kind: "city"; cityId: number }
  | { kind: "country"; polityId: number }
  | { kind: "world" }
  | { kind: "none" };

interface JourneySnapshot {
  jdn: number;
  lat: number;
  lng: number;
  bearingRad: number;
  medium: TravelMedium;
  pawnState: PawnVisualState;
  isSettledInCity: boolean;
  polityId: number;
  currentCityId: number | null;
  daysElapsed: number;
  landKm: number;
  seaKm: number;
  wanderPoints: number;
  sailPoints: number;
  settlePoints: number;
  totalPoints: number;
  trail: CompactPathPoint[];
  summarySteps: string[];
  chronicle: ChronicleEntry[];
}

interface QuickTransitSpec {
  fromLat: number;
  fromLng: number;
  toLat: number;
  toLng: number;
  prevLat: number;
  prevLng: number;
  kmSinceTrailPt: number;
  startMs: number;
  durationMs: number;
  transitPawn: PawnVisualState;
  medium: TravelMedium;
  jdn: number;
  polityId: number;
  finalCityId?: number;
  onComplete: () => void;
}

const DEFAULT_LOBBY_JDN = isoToJdn("1914-06-28");

function getOrCreatePlayerId(): string {
  if (typeof window === "undefined") return "ssr";
  let pid = window.sessionStorage.getItem("peregrinu_player_id");
  if (!pid) {
    pid =
      "p_" +
      Math.random().toString(36).slice(2, 10) +
      Date.now().toString(36).slice(-4);
    window.sessionStorage.setItem("peregrinu_player_id", pid);
  }
  return pid;
}

/** Finds nearest valid water coordinate directly off `city`'s own coast so a ship NEVER spawns on dry land or across a peninsula */
function findNearestHarborWater(
  city: WorldCity,
  loaded: LoadedClientWorld
): { lat: number; lng: number } {
  const wm = loaded.world;
  const hint = loaded.seaRouter.getHarborWaterPoint(city);
  const hintDistKm = haversineKm(city.lat, city.lng, hint[0], hint[1]);
  // Only accept precomputed harbor hint if it is on water AND genuinely local (<= 45 km of city!)
  if (hintDistKm <= 45 && !wm.isPointOnLand(hint[1], hint[0])) {
    return { lat: hint[0], lng: hint[1] };
  }
  if (!wm.isPointOnLand(city.lng, city.lat)) {
    return { lat: city.lat, lng: city.lng };
  }
  // Concentric fine-ring search around city for the closest immediate coastal water
  for (const rKm of [3, 6, 10, 15, 22, 32, 44, 65]) {
    for (let a = 0; a < 36; a++) {
      const brg = (a * Math.PI * 2) / 36;
      const cand = stepLatLng(city.lat, city.lng, brg, rKm);
      if (!wm.isPointOnLand(cand.lng, cand.lat)) {
        return cand;
      }
    }
  }
  return { lat: city.lat, lng: city.lng };
}

function getPolityDisplayName(world: WorldModel, polityId: number): string {
  if (polityId > 0 && world.polities[polityId]) {
    return world.polities[polityId].name;
  }
  return "Unclaimed Land";
}

export default function PeregrinuGame() {
  const [world, setWorld] = useState<LoadedClientWorld | null>(null);
  const [globeReady, setGlobeReady] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [playerId, setPlayerId] = useState<string>("");
  const [playerName, setPlayerName] = useState<string>("");
  const [selectedMode, setSelectedMode] = useState<GameMode>("efficient");
  const [initialUrlCode, setInitialUrlCode] = useState<string>("");

  const [room, setRoom] = useState<RoomState | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const renameTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [serverClockOffsetMs, setServerClockOffsetMs] = useState<number>(0);
  const [busy, setBusy] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [previewJdn, setPreviewJdn] = useState<number>(DEFAULT_LOBBY_JDN);
  const [scoutJdn, setScoutJdn] = useState<number | null>(null);
  const [journeyJdn, setJourneyJdn] = useState<number>(DEFAULT_LOBBY_JDN);

  const [hudLat, setHudLat] = useState<number>(48.8566);
  const [hudLng, setHudLng] = useState<number>(2.3522);
  const [medium, setMedium] = useState<TravelMedium>("land");
  const [pawnState, setPawnState] = useState<PawnVisualState>("stagecoach");
  const [isSettledInCity, setIsSettledInCity] = useState<boolean>(false);
  const [polityId, setPolityId] = useState<number>(0);
  const [currentCityId, setCurrentCityId] = useState<number | null>(null);

  const [selection, setSelection] = useState<InspectSelection>({
    kind: "none",
  });
  const [playerMode, setPlayerMode] = useState<ControllerPlayerMode>("wander");
  const [isHoveringSettle, setIsHoveringSettle] = useState<boolean>(false);
  const [hoveredEventJdn, setHoveredEventJdn] = useState<number | null>(null);
  const [focusedPopupCityId, setFocusedPopupCityId] = useState<number | null>(
    null
  );

  // Clear popup-focused peek city whenever the user changes/closes the active selection
  useEffect(() => {
    setFocusedPopupCityId(null);
  }, [selection]);

  const [daysElapsed, setDaysElapsed] = useState<number>(0);
  const [landKm, setLandKm] = useState<number>(0);
  const [seaKm, setSeaKm] = useState<number>(0);
  const [wanderPoints, setWanderPoints] = useState<number>(0);
  const [sailPoints, setSailPoints] = useState<number>(0);
  const [settlePoints, setSettlePoints] = useState<number>(0);
  const [totalPoints, setTotalPoints] = useState<number>(0);
  const [trail, setTrail] = useState<CompactPathPoint[]>([]);
  const [summarySteps, setSummarySteps] = useState<string[]>([]);
  const [chronicle, setChronicle] = useState<ChronicleEntry[]>([]);
  const [undoStack, setUndoStack] = useState<JourneySnapshot[]>([]);

  const [reachedDest, setReachedDest] = useState<boolean>(false);
  const [lockedIn, setLockedIn] = useState<boolean>(false);
  const [bestReachedPts, setBestReachedPts] = useState<number | null>(null);

  const [showLiveChronicle, setShowLiveChronicle] = useState<boolean>(false);
  const [followPawn, setFollowPawn] = useState<boolean>(true);
  const [cameraFrameSignal, setCameraFrameSignal] = useState<{
    seq: number;
    lat: number;
    lng: number;
    dist?: number;
  }>({ seq: 0, lat: 46, lng: 4, dist: 1.38 });
  const [zoomSignal, setZoomSignal] = useState<{ seq: number; delta: number }>({
    seq: 0,
    delta: 0,
  });
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [remainingSec, setRemainingSec] = useState<number>(300);
  const [seaCurrentInfo, setSeaCurrentInfo] = useState<{
    ptsPerKm: number;
    currentName: string;
  }>({ ptsPerKm: 0.1, currentName: "" });

  // Universal Route Replay + Floating Globe Chronicle Events
  const [replayPlaybackState, setReplayPlaybackState] =
    useState<ReplayPlaybackState>("idle");
  const [isInitialOptimalIntro, setIsInitialOptimalIntro] =
    useState<boolean>(false);
  const isReplayActive = replayPlaybackState !== "idle";
  const replayPausedRef = useRef<boolean>(false);
  replayPausedRef.current = replayPlaybackState === "paused";
  const [replayRunSeq, setReplayRunSeq] = useState<number>(0);
  const [replayingPathId, setReplayingPathId] = useState<string | null>("best");
  const [replayingPathLabel, setReplayingPathLabel] = useState<string>(
    "Reference Route"
  );
  const [replayingPathColor, setReplayingPathColor] =
    useState<string>("#b8860b");
  const [cinematicTrail, setCinematicTrail] = useState<CompactPathPoint[]>([]);
  const [floatingEvents, setFloatingEvents] = useState<FloatingGlobeEvent[]>(
    []
  );
  const [selectedPathId, setSelectedPathId] = useState<string | null>("best");
  const [activeChronicleIdx, setActiveChronicleIdx] = useState<number | null>(
    null
  );

  // 60fps synchronous refs
  const livePawnRef = useRef<LivePawnSync>({
    lat: 48.8566,
    lng: 2.3522,
    bearingRad: 0,
    pawnState: "stagecoach",
    speedRatio: 0,
    altitudeOut: 0.35,
  });

  const physicsRef = useRef({
    lat: 48.8566,
    lng: 2.3522,
    bearingRad: 0,
    landKm: 0,
    seaKm: 0,
    wanderPoints: 0,
    sailPoints: 0,
    settlePoints: 0,
    totalPoints: 0,
    currentCityId: null as number | null,
    trail: [] as CompactPathPoint[],
    summarySteps: [] as string[],
    chronicle: [] as ChronicleEntry[],
  });

  const helmVecRef = useRef<HelmVector>({
    dx: 0,
    dy: 0,
    active: false,
    headingDeg: 0,
    bearingRad: 0,
    thrust: 0,
  });

  const quickTransitRef = useRef<QuickTransitSpec | null>(null);
  const replayDataRef = useRef<{
    pts: CompactPathPoint[];
    chronicle: ChronicleEntry[];
  }>({ pts: [], chronicle: [] });
  const floatingIdSeqRef = useRef<number>(1);
  const departedCityIdRef = useRef<number | null>(null);
  const kmSinceSnapshotRef = useRef<number>(0);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initializedRoundKeyRef = useRef<string>("");
  const revealTriggeredKeyRef = useRef<string>("");

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 3200);
  }, []);

  const frameCamera = useCallback(
    (lat: number, lng: number, dist?: number, lockFollow = false) => {
      setFollowPawn(lockFollow);
      setCameraFrameSignal((prev) => ({
        seq: prev.seq + 1,
        lat,
        lng,
        dist,
      }));
    },
    []
  );

  useEffect(() => {
    setPlayerId(getOrCreatePlayerId());
    const savedName = window.localStorage.getItem("peregrinu_player_name");
    if (
      savedName &&
      savedName.trim() &&
      savedName.trim().toLowerCase() !== "marco polo"
    ) {
      setPlayerName(savedName);
    } else {
      const rnd = pickRandomNickname();
      setPlayerName(rnd);
      window.localStorage.setItem("peregrinu_player_name", rnd);
    }

    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get("room");
    if (roomParam) setInitialUrlCode(roomParam.toUpperCase());

    loadClientWorld()
      .then((w) => {
        setWorld(w);
        // Yield a frame so lobby interactions stay responsive while Globe3D initializes
        requestAnimationFrame(() => {
          setTimeout(() => setGlobeReady(true), 40);
        });
      })
      .catch((err) => {
        console.error(err);
        setLoadError(
          "Could not load historical datasets. Ensure build:data has generated /public/data."
        );
      });
  }, []);

  const syncNicknameToRoom = useCallback(
    (nextName: string) => {
      if (!room || room.status !== "lobby" || !playerId) return;
      if (renameTimerRef.current) clearTimeout(renameTimerRef.current);
      renameTimerRef.current = setTimeout(async () => {
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({ type: "rename", playerName: nextName })
          );
          return;
        }
        try {
          const res = await fetch(`/api/rooms/${room.code}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "rename",
              playerId,
              playerName: nextName,
            }),
          });
          if (res.ok) {
            const data = await res.json();
            if (data.room) setRoom(data.room);
          }
        } catch {
          // Ignore transient rename error
        }
      }, 220);
    },
    [room, playerId]
  );

  const handlePlayerNameChange = (nm: string) => {
    setPlayerName(nm);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("peregrinu_player_name", nm);
    }
    syncNicknameToRoom(nm);
  };

  const handleRandomizeName = () => {
    const exclude = new Set<string>([
      playerName,
      ...(room?.players.map((p) => p.name) || []),
    ]);
    const next = pickRandomNickname(exclude);
    setPlayerName(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("peregrinu_player_name", next);
    }
    syncNicknameToRoom(next);
  };

  const nextSettleEvent = useMemo<SettleEventCandidate | null>(() => {
    if (!world || polityId <= 0) return null;
    return world.world.getNextSettleEventForPolity(polityId, journeyJdn);
  }, [world, polityId, journeyJdn]);

  // Hover = preview, Click = commit! Settle mode & popup event hovers preview cleanly without mutating journeyJdn!
  const displayedJdn = useMemo(() => {
    if (hoveredEventJdn !== null) return hoveredEventJdn;
    if (!room || room.status === "lobby") return previewJdn;
    if (
      room.status === "playing" &&
      playerMode === "settle" &&
      isHoveringSettle &&
      nextSettleEvent
    ) {
      return nextSettleEvent.jdn;
    }
    if (scoutJdn !== null) return scoutJdn;
    return journeyJdn;
  }, [
    hoveredEventJdn,
    room,
    previewJdn,
    scoutJdn,
    playerMode,
    isHoveringSettle,
    nextSettleEvent,
    journeyJdn,
  ]);

  const yearsElapsed = daysToYears(daysElapsed);

  const currentRoundSpec = useMemo(() => {
    if (!room || room.currentRound < 1) return null;
    return room.rounds[room.currentRound - 1] || null;
  }, [room]);

  const syncPhysicsToReact = useCallback(() => {
    const ph = physicsRef.current;
    setHudLat(ph.lat);
    setHudLng(ph.lng);
    setLandKm(ph.landKm);
    setSeaKm(ph.seaKm);
    setWanderPoints(ph.wanderPoints);
    setSailPoints(ph.sailPoints);
    setSettlePoints(ph.settlePoints);
    setTotalPoints(ph.totalPoints);
    setCurrentCityId(ph.currentCityId);
    setTrail([...ph.trail]);
    setSummarySteps([...ph.summarySteps]);
    setChronicle([...ph.chronicle]);
  }, []);

  const submitProgressToServer = useCallback(
    async (
      override: Partial<PlayerRoundSubmission> & {
        forceReplace?: boolean;
        endRound?: boolean;
      } = {}
    ) => {
      if (!room || room.status !== "playing" || !playerId) return;
      const ph = physicsRef.current;
      const payload: Partial<PlayerRoundSubmission> = {
        reachedDestination: override.reachedDestination ?? reachedDest,
        lockedIn: override.lockedIn ?? lockedIn,
        daysElapsed: override.daysElapsed ?? daysElapsed,
        yearsElapsed:
          override.yearsElapsed ??
          Number(daysToYears(override.daysElapsed ?? daysElapsed).toFixed(2)),
        landKm: Math.round(override.landKm ?? ph.landKm),
        seaKm: Math.round(override.seaKm ?? ph.seaKm),
        totalPoints: Math.round(override.totalPoints ?? ph.totalPoints),
        path: override.path ?? ph.trail,
        summarySteps: override.summarySteps ?? ph.summarySteps,
        chronicle: override.chronicle ?? ph.chronicle,
      };
      const isCriticalTransition = Boolean(
        override.endRound || override.lockedIn || override.reachedDestination
      );
      try {
        if (
          !isCriticalTransition &&
          wsRef.current &&
          wsRef.current.readyState === WebSocket.OPEN
        ) {
          wsRef.current.send(
            JSON.stringify({
              type: "submit",
              submission: payload,
              forceReplace: Boolean(override.forceReplace),
            })
          );
          return;
        }
        const res = await fetch(`/api/rooms/${room.code}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: override.endRound ? "end_round" : "submit",
            playerId,
            submission: payload,
            forceReplace: Boolean(override.forceReplace),
          }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.room) {
            setRoom(data.room);
            if (data.serverNow) {
              setServerClockOffsetMs(data.serverNow - Date.now());
            }
          }
        }
      } catch {
        // Ignore transient network hiccup
      }
    },
    [room, playerId, reachedDest, lockedIn, daysElapsed]
  );

  // Periodically save partial/incomplete progress so every player's path can ALWAYS be replayed even if incomplete!
  useEffect(() => {
    if (!room || room.status !== "playing" || lockedIn) return;
    const iv = setInterval(() => {
      if (physicsRef.current.trail.length >= 1) {
        submitProgressToServer();
      }
    }, 7000);
    return () => clearInterval(iv);
  }, [room, lockedIn, submitProgressToServer]);

  // Initialize new round
  useEffect(() => {
    if (!world || !room || room.status !== "playing" || !currentRoundSpec) {
      return;
    }
    const rKey = `${room.code}:R${room.currentRound}:${currentRoundSpec.startJdn}`;
    if (initializedRoundKeyRef.current === rKey) return;
    initializedRoundKeyRef.current = rKey;

    const wm = world.world;
    const startCity = wm.cities[currentRoundSpec.startCityId];
    // Safety guard: if server bundles were regenerated while this browser tab was open,
    // reload client world datasets immediately so client & server city IDs never disagree!
    if (
      room.worldVersion &&
      world.version &&
      world.version !== "unversioned" &&
      room.worldVersion !== world.version
    ) {
      initializedRoundKeyRef.current = "";
      loadClientWorld(true)
        .then((fresh) => setWorld(fresh))
        .catch(() => {});
      return;
    }

    const startPid = wm.getCityOwnerAt(startCity.id, currentRoundSpec.startJdn);
    const pName = getPolityDisplayName(wm, startPid);
    const startCityName = getCityDisplayName(
      startCity,
      currentRoundSpec.startJdn
    );

    const startText = `${startCityName}, ${pName}`;
    const initPt: CompactPathPoint = {
      lat: startCity.lat,
      lng: startCity.lng,
      jdn: currentRoundSpec.startJdn,
      medium: "land",
      pawnState: "stagecoach",
      polityId: startPid,
      cityId: startCity.id,
      event: startText,
    };
    const initChr: ChronicleEntry = {
      kind: "arrival",
      text: startText,
      jdn: currentRoundSpec.startJdn,
      lat: startCity.lat,
      lng: startCity.lng,
      medium: "land",
      pawnState: "stagecoach",
      polityId: startPid,
      cityId: startCity.id,
    };

    physicsRef.current = {
      lat: startCity.lat,
      lng: startCity.lng,
      bearingRad: 0,
      landKm: 0,
      seaKm: 0,
      wanderPoints: 0,
      sailPoints: 0,
      settlePoints: 0,
      totalPoints: 0,
      currentCityId: startCity.id,
      trail: [initPt],
      summarySteps: [startText],
      chronicle: [initChr],
    };

    livePawnRef.current = {
      lat: startCity.lat,
      lng: startCity.lng,
      bearingRad: 0,
      pawnState: "stagecoach",
      speedRatio: 0,
      altitudeOut: 0.22,
    };

    quickTransitRef.current = null;
    setJourneyJdn(currentRoundSpec.startJdn);
    setScoutJdn(null);
    setHudLat(startCity.lat);
    setHudLng(startCity.lng);
    setMedium("land");
    setPawnState("stagecoach");
    setIsSettledInCity(false);
    setPolityId(startPid);
    setCurrentCityId(startCity.id);
    setSelection({ kind: "none" });
    setPlayerMode("wander");
    setIsHoveringSettle(false);
    setDaysElapsed(0);
    setLandKm(0);
    setSeaKm(0);
    setWanderPoints(0);
    setSailPoints(0);
    setSettlePoints(0);
    setTotalPoints(0);
    setTrail([initPt]);
    setSummarySteps([startText]);
    setChronicle([initChr]);
    setUndoStack([]);
    setReachedDest(false);
    setLockedIn(false);
    setBestReachedPts(null);
    setIsInitialOptimalIntro(false);
    setReplayPlaybackState("idle");
    setFloatingEvents([]);
    setActiveChronicleIdx(null);
    departedCityIdRef.current = startCity.id;
    kmSinceSnapshotRef.current = 0;

    frameCamera(startCity.lat, startCity.lng, 1.22, true);
  }, [world, room, currentRoundSpec, frameCamera]);

  // Establish push-only WebSocket connection with the room (replaces 2s HTTP polling!)
  useEffect(() => {
    if (!room?.code || !playerId) {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      return;
    }

    const code = room.code;
    let disposed = false;
    let socket: WebSocket | null = null;
    let sse: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    let retryDelayMs = 800;

    const applyServerPush = (ev: RoomServerPushEvent) => {
      if ("serverNow" in ev && typeof ev.serverNow === "number") {
        setServerClockOffsetMs(ev.serverNow - Date.now());
      }
      if (ev.type === "rematch") {
        initializedRoundKeyRef.current = "";
        revealTriggeredKeyRef.current = "";
        pushedBeforeExpiryRef.current = "";
      }
      if (
        ev.type === "room_snapshot" ||
        ev.type === "round_start" ||
        ev.type === "round_end" ||
        ev.type === "rematch"
      ) {
        setRoom(ev.room);
      } else if (ev.type === "player_joined" || ev.type === "player_updated") {
        setRoom((prev) =>
          prev && prev.code === code
            ? { ...prev, players: ev.players, updatedAt: ev.updatedAt }
            : prev
        );
      } else if (ev.type === "mode_changed") {
        setRoom((prev) =>
          prev && prev.code === code
            ? {
                ...prev,
                mode: ev.mode,
                roundDurationSec: ev.roundDurationSec,
                updatedAt: ev.updatedAt,
              }
            : prev
        );
      } else if (ev.type === "player_locked") {
        setRoom((prev) => {
          if (!prev || prev.code !== code) return prev;
          const curSubs = prev.submissions[ev.roundNumber] || {};
          return {
            ...prev,
            updatedAt: ev.updatedAt,
            submissions: {
              ...prev.submissions,
              [ev.roundNumber]: {
                ...curSubs,
                [ev.submission.playerId]: ev.submission,
              },
            },
          };
        });
      }
    };

    const startSseFallback = () => {
      if (disposed || sse) return;
      const es = new EventSource(
        `/api/rooms/${encodeURIComponent(code)}/events?playerId=${encodeURIComponent(playerId)}`
      );
      sse = es;
      es.onmessage = (msg) => {
        try {
          applyServerPush(JSON.parse(msg.data) as RoomServerPushEvent);
        } catch {
          // Ignore malformed event
        }
      };
      es.onerror = () => {
        es.close();
        sse = null;
        if (!disposed) {
          reconnectTimer = setTimeout(connectWebSocket, retryDelayMs);
          retryDelayMs = Math.min(retryDelayMs * 2, 10000);
        }
      };
    };

    const connectWebSocket = () => {
      if (disposed) return;
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const url = `${proto}//${window.location.host}/api/rooms/${encodeURIComponent(code)}/ws?playerId=${encodeURIComponent(playerId)}`;
      let opened = false;

      const ws = new WebSocket(url);
      socket = ws;
      wsRef.current = ws;

      ws.addEventListener("open", () => {
        opened = true;
        retryDelayMs = 800;
        heartbeatTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "ping" }));
          }
        }, 25000);
      });

      ws.addEventListener("message", (msg) => {
        try {
          const ev = JSON.parse(String(msg.data)) as RoomServerPushEvent;
          applyServerPush(ev);
        } catch {
          // Ignore malformed message
        }
      });

      ws.addEventListener("close", () => {
        if (heartbeatTimer) {
          clearInterval(heartbeatTimer);
          heartbeatTimer = null;
        }
        if (wsRef.current === ws) wsRef.current = null;
        if (disposed) return;
        if (!opened) {
          // Fallback to SSE stream if running under bare next dev without WS upgrade handler
          startSseFallback();
          return;
        }
        reconnectTimer = setTimeout(connectWebSocket, retryDelayMs);
        retryDelayMs = Math.min(retryDelayMs * 2, 10000);
      });

      ws.addEventListener("error", () => {
        // Error fires right before close
      });
    };

    connectWebSocket();

    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      if (socket) {
        socket.close();
        socket = null;
      }
      if (sse) {
        sse.close();
        sse = null;
      }
      wsRef.current = null;
    };
  }, [room?.code, playerId]);

  // Countdown timer + authoritative expiry trigger when timer hits 00:00
  const pushedBeforeExpiryRef = useRef<string>("");
  const lastExpiryCheckAtRef = useRef<number>(0);
  useEffect(() => {
    if (!room || room.status !== "playing" || !room.roundEndsAt) return;
    const roomCode = room.code;
    const roundNum = room.currentRound;
    const roundEndsAt = room.roundEndsAt;

    const timer = setInterval(() => {
      const nowServer = Date.now() + serverClockOffsetMs;
      const sec = Math.max(0, Math.ceil((roundEndsAt - nowServer) / 1000));
      setRemainingSec(sec);

      const expKey = `${roomCode}:${roundNum}`;
      if (sec <= 2 && pushedBeforeExpiryRef.current !== expKey) {
        pushedBeforeExpiryRef.current = expKey;
        syncPhysicsToReact();
        void submitProgressToServer();
      }

      // Actively trigger server round finalization once timer reaches 00:00
      if (nowServer >= roundEndsAt) {
        const nowLocal = Date.now();
        if (nowLocal - lastExpiryCheckAtRef.current >= 1500) {
          lastExpiryCheckAtRef.current = nowLocal;
          void (async () => {
            try {
              const res = await fetch(`/api/rooms/${roomCode}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  action: "check_timer",
                  playerId,
                }),
              });
              if (res.ok) {
                const data = await res.json();
                if (data.room) setRoom(data.room);
                if (data.serverNow) {
                  setServerClockOffsetMs(data.serverNow - Date.now());
                }
              }
            } catch {
              // Retry on next interval tick
            }
          })();
        }
      }
    }, 250);
    return () => clearInterval(timer);
  }, [
    room,
    playerId,
    serverClockOffsetMs,
    syncPhysicsToReact,
    submitProgressToServer,
  ]);

  // Safety sync while sealed & waiting in multiplayer (catches any missed WS/SSE push on mobile/Vercel)
  useEffect(() => {
    if (!room || room.status !== "playing" || !lockedIn || !playerId) return;
    const roomCode = room.code;
    const iv = setInterval(async () => {
      try {
        const res = await fetch(
          `/api/rooms/${encodeURIComponent(roomCode)}?playerId=${encodeURIComponent(playerId)}`,
          { cache: "no-store" }
        );
        if (res.ok) {
          const data = await res.json();
          if (data.room) setRoom(data.room);
          if (data.serverNow) {
            setServerClockOffsetMs(data.serverNow - Date.now());
          }
        }
      } catch {
        // Ignore transient sync error
      }
    }, 2500);
    return () => clearInterval(iv);
  }, [room, lockedIn, playerId]);

  // =========================================================================
  // UNIVERSAL ROUTE REPLAY (Reference Route OR Any Player's Route, Even Incomplete!)
  // + Floating White Fading Chronicle Events Rising From Player on Globe!
  // =========================================================================
  const startPathReplay = useCallback(
    (targetPathId: string, isIntro: boolean = false) => {
      if (!room || !currentRoundSpec) return;

      let rawPts: CompactPathPoint[] = [];
      let rawChr: ChronicleEntry[] = [];
      let label = "Reference Route";
      let color = "#b8860b";

      if (targetPathId === "best") {
        rawPts = currentRoundSpec.bestPath?.path || [];
        rawChr = currentRoundSpec.bestPath?.chronicle || [];
      } else {
        const subs = room.submissions[room.currentRound] || {};
        const sub = subs[targetPathId];
        if (!sub) return;
        rawPts = sub.path || [];
        rawChr =
          sub.chronicle && sub.chronicle.length > 0
            ? sub.chronicle
            : (sub.summarySteps || []).map((s, idx) => {
                const p =
                  rawPts[Math.min(idx, Math.max(0, rawPts.length - 1))];
                return {
                  text: s,
                  jdn: p?.jdn ?? currentRoundSpec.startJdn,
                  lat: p?.lat ?? 0,
                  lng: p?.lng ?? 0,
                  medium: p?.medium ?? "land",
                  pawnState: p?.pawnState ?? "stagecoach",
                  polityId: p?.polityId ?? 0,
                  cityId: p?.cityId,
                };
              });
        label = `${sub.playerName}${!sub.reachedDestination ? " (Incomplete)" : ""}`;
        color = sub.playerId === playerId ? "#1f4b66" : sub.playerColor;
      }

      const validPts = rawPts.filter(
        (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng)
      );
      if (validPts.length === 0) return;

      const normalizedChr = normalizeChronicleEntries(rawChr, world?.world);
      replayDataRef.current = { pts: validPts, chronicle: normalizedChr };
      const firstPt = validPts[0];
      livePawnRef.current = {
        ...livePawnRef.current,
        lat: firstPt.lat,
        lng: firstPt.lng,
        pawnState: firstPt.pawnState || (firstPt.medium === "sea" ? "boat" : "stagecoach"),
        speedRatio: 0,
      };
      setJourneyJdn(firstPt.jdn);
      if (firstPt.polityId > 0) setPolityId(firstPt.polityId);
      setMedium(firstPt.medium);
      setSelection({ kind: "none" });
      setScoutJdn(null);
      setActiveChronicleIdx(null);
      setReplayingPathId(targetPathId);
      setReplayingPathLabel(label);
      setReplayingPathColor(color);
      setSelectedPathId(targetPathId);
      setCinematicTrail([firstPt]);
      setFloatingEvents([]);
      frameCamera(firstPt.lat, firstPt.lng, 1.5, true);
      setIsInitialOptimalIntro(isIntro);
      setReplayRunSeq((seq) => seq + 1);
      setReplayPlaybackState("playing");
    },
    [room, currentRoundSpec, playerId, frameCamera, world]
  );

  // Pick the winning route to auto-replay on reveal:
  // If any finished player beats the Reference Route (lower score), replay that player's route instead!
  const winningRevealPathId = useMemo<string>(() => {
    if (!room || room.status !== "reveal" || !currentRoundSpec) return "best";
    const refPts = currentRoundSpec.bestPath.totalPoints;
    const subs = Object.values(room.submissions[room.currentRound] || {});
    let bestPlayer: PlayerRoundSubmission | null = null;
    for (const s of subs) {
      if (!s.reachedDestination || !s.path || s.path.length === 0) continue;
      if (
        s.totalPoints < refPts &&
        (!bestPlayer || s.totalPoints < bestPlayer.totalPoints)
      ) {
        bestPlayer = s;
      }
    }
    return bestPlayer ? bestPlayer.playerId : "best";
  }, [room, currentRoundSpec]);

  useEffect(() => {
    if (!room || room.status !== "reveal" || !currentRoundSpec) return;
    const revKey = `${room.code}:R${room.currentRound}:${currentRoundSpec.startJdn}:${room.roundStartedAt ?? 0}`;
    if (revealTriggeredKeyRef.current === revKey) return;
    revealTriggeredKeyRef.current = revKey;
    startPathReplay(winningRevealPathId, true);
  }, [room, currentRoundSpec, winningRevealPathId, startPathReplay]);

  useEffect(() => {
    if (!isReplayActive) return;
    const { pts, chronicle: chrList } = replayDataRef.current;
    if (!pts || pts.length === 0) {
      setReplayPlaybackState("idle");
      return;
    }

    const spawnFloatingAt = (
      text: string,
      lat: number,
      lng: number,
      durationMs = 3800,
      replace = false
    ) => {
      const id = floatingIdSeqRef.current++;
      const nextEv: FloatingGlobeEvent = {
        id,
        text,
        lat,
        lng,
        spawnedAtMs: performance.now(),
        durationMs,
      };
      setFloatingEvents((prev) =>
        replace ? [nextEv] : [...prev.slice(-8), nextEv]
      );
    };

    if (pts.length === 1) {
      const only = pts[0];
      livePawnRef.current = {
        ...livePawnRef.current,
        lat: only.lat,
        lng: only.lng,
        pawnState: only.pawnState || "stagecoach",
        speedRatio: 0,
      };
      setJourneyJdn(only.jdn);
      setCinematicTrail(pts);
      if (chrList[0]) {
        spawnFloatingAt(chrList[0].text, only.lat, only.lng);
      }
      const t = setTimeout(() => setReplayPlaybackState("idle"), 2200);
      return () => clearTimeout(t);
    }

    let cancelled = false;
    let lastFrameNow: number | null = null;
    let travelElapsedMs = 0;
    let finishTimer: ReturnType<typeof setTimeout> | null = null;

    const wm = world?.world ?? null;

    const segWeights: number[] = [];
    const cumWeights: number[] = [0];
    // For any settling segment (p1.jdn > p0.jdn at the same location), clamp the
    // interpolated map date strictly before the first sovereignty change event
    // so map borders NEVER evolve ahead of the synced settlement/switch HUD event!
    const segPreSwitchMaxJdn: number[] = [];
    let totalWeight = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dKm = haversineKm(a.lat, a.lng, b.lat, b.lng);
      const dYears = Math.abs(b.jdn - a.jdn) / 365.25;
      const isSettle = b.jdn > a.jdn && dKm < 35;
      const w = isSettle
        ? Math.min(2.4, 1.0 + dYears * 0.2)
        : Math.max(0.05, Math.min(1.5, dKm / 620));
      segWeights.push(w);
      totalWeight += w;
      cumWeights.push(totalWeight);

      if (isSettle && wm) {
        const rid =
          a.cityId !== undefined && wm.cities[a.cityId]
            ? wm.cities[a.cityId].regionId
            : wm.findRegionAt(a.lng, a.lat);
        const p0Owner =
          rid >= 0 ? wm.getRegionOwnerAt(rid, a.jdn) : a.polityId;
        let maxPre = Math.max(a.jdn, b.jdn - 1);
        if (rid >= 0) {
          for (let ei = 0; ei < wm.events.length; ei++) {
            const ev = wm.events[ei];
            if (ev.jdn <= a.jdn) continue;
            if (ev.jdn > b.jdn) break;
            const tr = ev.transfers;
            let switched = false;
            for (let t = 0; t + 1 < tr.length; t += 2) {
              if (tr[t] === rid && tr[t + 1] !== p0Owner) {
                switched = true;
                break;
              }
            }
            if (switched) {
              maxPre = Math.max(a.jdn, ev.jdn - 1);
              break;
            }
          }
        }
        segPreSwitchMaxJdn.push(maxPre);
      } else {
        segPreSwitchMaxJdn.push(b.jdn);
      }
    }
    if (totalWeight <= 0) totalWeight = 1;
    const durationMs = Math.min(16500, Math.max(5000, totalWeight * 1020));

    interface ReplayPauseStop {
      triggerW: number;
      ptIdx: number;
      lat: number;
      lng: number;
      jdn: number;
      polityId: number;
      medium: TravelMedium;
      pawnState: PawnVisualState;
      events: { text: string; fired: boolean }[];
      pauseDurationMs: number;
      eventDurationMs: number;
      replaceFloating: boolean;
      completed: boolean;
    }

    const isEntrySignificantStop = (ce: ChronicleEntry): boolean =>
      ce.kind === "settlement_end" ||
      ce.kind === "country_switch" ||
      (!ce.kind &&
        (ce.pawnState === "house" ||
          ce.text.includes("→") ||
          ce.text.includes("->") ||
          ce.text.toLowerCase().includes("settled")));

    const pauseStops: ReplayPauseStop[] = [];
    const passThroughEvents: {
      triggerW: number;
      lat: number;
      lng: number;
      text: string;
      fired: boolean;
    }[] = [];

    let lastMatchedPtIdx = 0;
    for (let cIdx = 0; cIdx < chrList.length; cIdx++) {
      const ce = chrList[cIdx];
      let bestPtIdx = lastMatchedPtIdx;
      let bestScore = Infinity;
      for (let pIdx = lastMatchedPtIdx; pIdx < pts.length; pIdx++) {
        const p = pts[pIdx];
        const dayDiff = Math.abs(p.jdn - ce.jdn) * 1.2;
        const distKm = haversineKm(p.lat, p.lng, ce.lat, ce.lng);
        const cityBonus =
          ce.cityId !== undefined && p.cityId === ce.cityId ? -30 : 0;
        const sc = dayDiff + distKm + cityBonus;
        if (sc < bestScore) {
          bestScore = sc;
          bestPtIdx = pIdx;
        }
        if (
          dayDiff === 0 &&
          distKm < 1 &&
          (ce.cityId === undefined || p.cityId === ce.cityId)
        ) {
          break;
        }
      }
      lastMatchedPtIdx = bestPtIdx;
      const trigW = cumWeights[bestPtIdx] ?? 0;
      const matchedPt = pts[bestPtIdx] || pts[0];

      const isSignificantStop = isEntrySignificantStop(ce);

      if (!isSignificantStop) {
        let followedBySettlementHere = false;
        for (let nIdx = cIdx + 1; nIdx < chrList.length; nIdx++) {
          const nextCe = chrList[nIdx];
          const samePlace =
            haversineKm(matchedPt.lat, matchedPt.lng, nextCe.lat, nextCe.lng) <
            35;
          if (!samePlace) break;
          if (isEntrySignificantStop(nextCe) && nextCe.jdn > ce.jdn) {
            followedBySettlementHere = true;
            break;
          }
        }

        if (followedBySettlementHere) {
          const arrMedium: TravelMedium = ce.medium || matchedPt.medium || "land";
          const arrPawn: PawnVisualState =
            ce.pawnState && ce.pawnState !== "house"
              ? ce.pawnState
              : matchedPt.pawnState && matchedPt.pawnState !== "house"
                ? matchedPt.pawnState
                : arrMedium === "sea"
                  ? "boat"
                  : "stagecoach";
          pauseStops.push({
            triggerW: trigW,
            ptIdx: bestPtIdx,
            lat: matchedPt.lat,
            lng: matchedPt.lng,
            jdn: ce.jdn,
            polityId: ce.polityId || matchedPt.polityId,
            medium: arrMedium,
            pawnState: arrPawn,
            events: [{ text: ce.text, fired: false }],
            pauseDurationMs: 1650,
            eventDurationMs: 1600,
            replaceFloating: false,
            completed: false,
          });
        } else {
          passThroughEvents.push({
            triggerW: trigW,
            lat: matchedPt.lat,
            lng: matchedPt.lng,
            text: ce.text,
            fired: false,
          });
        }
        continue;
      }

      const prevStop = pauseStops[pauseStops.length - 1];
      if (
        prevStop &&
        prevStop.replaceFloating &&
        Math.abs(ce.jdn - prevStop.jdn) <= 1 &&
        haversineKm(
          matchedPt.lat,
          matchedPt.lng,
          prevStop.lat,
          prevStop.lng
        ) < 35
      ) {
        prevStop.events.push({ text: ce.text, fired: false });
        prevStop.pauseDurationMs =
          2400 + Math.max(0, prevStop.events.length - 1) * 1100;
      } else {
        pauseStops.push({
          triggerW: trigW,
          ptIdx: bestPtIdx,
          lat: matchedPt.lat,
          lng: matchedPt.lng,
          jdn: ce.jdn,
          polityId: ce.polityId || matchedPt.polityId,
          medium: "land",
          pawnState: "house",
          events: [{ text: ce.text, fired: false }],
          pauseDurationMs: 2400,
          eventDurationMs: 3200,
          replaceFloating: true,
          completed: false,
        });
      }
    }

    let activeStop: ReplayPauseStop | null = null;
    let pauseElapsedMs = 0;
    let lastSyncedJdn = -1;
    let lastSyncedPolity = -1;
    let lastSyncedMedium: TravelMedium | null = null;

    const syncReplayHud = (
      nextJdn: number,
      nextPolity: number,
      nextMedium: TravelMedium
    ) => {
      if (nextJdn !== lastSyncedJdn) {
        lastSyncedJdn = nextJdn;
        setJourneyJdn(nextJdn);
      }
      if (nextPolity > 0 && nextPolity !== lastSyncedPolity) {
        lastSyncedPolity = nextPolity;
        setPolityId(nextPolity);
      }
      if (nextMedium !== lastSyncedMedium) {
        lastSyncedMedium = nextMedium;
        setMedium(nextMedium);
      }
    };

    const stepAnim = (now: number) => {
      if (cancelled) return;
      if (replayPausedRef.current) {
        lastFrameNow = now;
        livePawnRef.current.speedRatio = 0;
        requestAnimationFrame(stepAnim);
        return;
      }
      if (lastFrameNow === null) lastFrameNow = now;
      const dtMs = Math.min(100, Math.max(0, now - lastFrameNow));
      lastFrameNow = now;

      if (activeStop) {
        pauseElapsedMs += dtMs;
        livePawnRef.current.lat = activeStop.lat;
        livePawnRef.current.lng = activeStop.lng;
        livePawnRef.current.pawnState = activeStop.pawnState;
        livePawnRef.current.speedRatio = 0;
        syncReplayHud(activeStop.jdn, activeStop.polityId, activeStop.medium);

        for (let eIdx = 0; eIdx < activeStop.events.length; eIdx++) {
          const ev = activeStop.events[eIdx];
          if (!ev.fired && pauseElapsedMs >= eIdx * 950) {
            ev.fired = true;
            spawnFloatingAt(
              ev.text,
              activeStop.lat,
              activeStop.lng,
              activeStop.eventDurationMs,
              activeStop.replaceFloating && eIdx === 0
            );
          }
        }

        if (pauseElapsedMs >= activeStop.pauseDurationMs) {
          activeStop.completed = true;
          activeStop = null;
          pauseElapsedMs = 0;
        } else {
          requestAnimationFrame(stepAnim);
          return;
        }
      } else {
        travelElapsedMs += dtMs;
      }

      let tNorm = Math.max(0, Math.min(1, travelElapsedMs / durationMs));
      let targetW = tNorm * totalWeight;

      const nextStop = pauseStops.find((s) => !s.completed);
      if (nextStop && targetW + 1e-4 >= nextStop.triggerW) {
        targetW = nextStop.triggerW;
        tNorm = Math.max(0, Math.min(1, targetW / totalWeight));
        travelElapsedMs = tNorm * durationMs;
        activeStop = nextStop;
        pauseElapsedMs = 0;
      }

      let acc = 0;
      let segIdx = 0;
      let segFrac = 0;
      for (let i = 0; i < segWeights.length; i++) {
        const w = segWeights[i];
        if (targetW <= acc + w || i === segWeights.length - 1) {
          segIdx = i;
          segFrac = w > 0 ? Math.max(0, Math.min(1, (targetW - acc) / w)) : 1;
          break;
        }
        acc += w;
      }

      const p0 = pts[segIdx];
      const p1 = pts[Math.min(pts.length - 1, segIdx + 1)];
      if (!p0 || !p1) {
        setReplayPlaybackState("idle");
        return;
      }

      let dLng = p1.lng - p0.lng;
      if (dLng > 180) dLng -= 360;
      if (dLng < -180) dLng += 360;
      const curLat = p0.lat + (p1.lat - p0.lat) * segFrac;
      let curLng = p0.lng + dLng * segFrac;
      if (curLng > 180) curLng -= 360;
      if (curLng < -180) curLng += 360;

      const segDistKm = haversineKm(p0.lat, p0.lng, p1.lat, p1.lng);
      const isSettlingSeg = p1.jdn > p0.jdn && segDistKm < 35;
      const beforeSettlingEnd = isSettlingSeg && segFrac < 1 - 1e-5;
      const curJdn = beforeSettlingEnd
        ? Math.round(
            p0.jdn + ((segPreSwitchMaxJdn[segIdx] ?? p0.jdn) - p0.jdn) * segFrac
          )
        : isSettlingSeg
          ? p1.jdn
          : Math.round(p0.jdn + (p1.jdn - p0.jdn) * segFrac);
      const isOnLandNow =
        wm && p1.medium === "sea"
          ? wm.isPointOnLand(curLng, curLat) &&
            wm.isPointInOpenCanal(curLng, curLat, curJdn) === null
          : false;
      const effectiveMedium: TravelMedium =
        p1.medium === "sea" && !isOnLandNow ? "sea" : "land";
      const curPawnState: PawnVisualState = isSettlingSeg
        ? "house"
        : effectiveMedium === "sea"
          ? "boat"
          : "stagecoach";

      const brg =
        segDistKm > 1.5
          ? initialBearingRad(p0.lat, p0.lng, p1.lat, p1.lng)
          : livePawnRef.current.bearingRad;

      livePawnRef.current = {
        ...livePawnRef.current,
        lat: activeStop ? activeStop.lat : curLat,
        lng: activeStop ? activeStop.lng : curLng,
        bearingRad: brg,
        pawnState: activeStop ? activeStop.pawnState : curPawnState,
        speedRatio: isSettlingSeg || activeStop || tNorm >= 1 ? 0 : 1,
      };

      const hudJdn = activeStop ? activeStop.jdn : curJdn;
      const hudPolity =
        activeStop?.polityId ||
        (beforeSettlingEnd
          ? p0.polityId
          : isSettlingSeg
            ? p1.polityId
            : segFrac > 0.5
              ? p1.polityId
              : p0.polityId);
      const hudMedium = activeStop ? activeStop.medium : effectiveMedium;
      syncReplayHud(hudJdn, hudPolity, hudMedium);

      // Float non-blocking pass-through arrival labels without stopping the camera/pawn
      for (const pev of passThroughEvents) {
        if (!pev.fired && targetW + 1e-4 >= pev.triggerW) {
          pev.fired = true;
          spawnFloatingAt(pev.text, pev.lat, pev.lng);
        }
      }

      // Fire the first event atomically on the same frame the stop switches the map & HUD
      if (activeStop && activeStop.events[0] && !activeStop.events[0].fired) {
        activeStop.events[0].fired = true;
        spawnFloatingAt(
          activeStop.events[0].text,
          activeStop.lat,
          activeStop.lng,
          activeStop.eventDurationMs,
          activeStop.replaceFloating
        );
      }

      if (tNorm < 1 || activeStop !== null) {
        requestAnimationFrame(stepAnim);
      } else {
        setCinematicTrail(pts);
        finishTimer = setTimeout(() => {
          if (!cancelled) {
            setIsInitialOptimalIntro(false);
            setReplayPlaybackState("idle");
            setFollowPawn(false);
          }
        }, 2200);
      }
    };

    const raf = requestAnimationFrame(stepAnim);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      if (finishTimer) clearTimeout(finishTimer);
    };
  }, [isReplayActive, replayRunSeq, world]);

  // Undo & Reset (Efficient mode)
  const pushUndoSnapshot = useCallback(() => {
    if (!room || room.mode !== "efficient") return;
    const ph = physicsRef.current;
    setUndoStack((prev) => [
      ...prev.slice(-60),
      {
        jdn: journeyJdn,
        lat: ph.lat,
        lng: ph.lng,
        bearingRad: ph.bearingRad,
        medium,
        pawnState,
        isSettledInCity,
        polityId,
        currentCityId: ph.currentCityId,
        daysElapsed,
        landKm: ph.landKm,
        seaKm: ph.seaKm,
        wanderPoints: ph.wanderPoints,
        sailPoints: ph.sailPoints,
        settlePoints: ph.settlePoints,
        totalPoints: ph.totalPoints,
        trail: [...ph.trail],
        summarySteps: [...ph.summarySteps],
        chronicle: [...ph.chronicle],
      },
    ]);
  }, [
    room,
    journeyJdn,
    medium,
    pawnState,
    isSettledInCity,
    polityId,
    daysElapsed,
  ]);

  const handleUndo = useCallback(() => {
    if (!room || room.mode !== "efficient" || lockedIn) return;
    quickTransitRef.current = null;
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      physicsRef.current = {
        lat: last.lat,
        lng: last.lng,
        bearingRad: last.bearingRad,
        landKm: last.landKm,
        seaKm: last.seaKm,
        wanderPoints: last.wanderPoints,
        sailPoints: last.sailPoints,
        settlePoints: last.settlePoints,
        totalPoints: last.totalPoints,
        currentCityId: last.currentCityId,
        trail: [...last.trail],
        summarySteps: [...last.summarySteps],
        chronicle: [...last.chronicle],
      };
      livePawnRef.current = {
        ...livePawnRef.current,
        lat: last.lat,
        lng: last.lng,
        bearingRad: last.bearingRad,
        pawnState: last.pawnState,
        speedRatio: 0,
      };
      setJourneyJdn(last.jdn);
      setScoutJdn(null);
      setHudLat(last.lat);
      setHudLng(last.lng);
      setMedium(last.medium);
      setPawnState(last.pawnState);
      setIsSettledInCity(last.isSettledInCity);
      setPolityId(last.polityId);
      setCurrentCityId(last.currentCityId);
      setDaysElapsed(last.daysElapsed);
      setLandKm(last.landKm);
      setSeaKm(last.seaKm);
      setWanderPoints(last.wanderPoints);
      setSailPoints(last.sailPoints);
      setSettlePoints(last.settlePoints);
      setTotalPoints(last.totalPoints);
      setTrail(last.trail);
      setSummarySteps(last.summarySteps);
      setChronicle(last.chronicle);
      setPlayerMode(
        last.pawnState === "house"
          ? "settle"
          : last.medium === "sea"
            ? "sail"
            : "wander"
      );
      setIsHoveringSettle(false);
      setReachedDest(
        currentRoundSpec
          ? last.currentCityId === currentRoundSpec.destCityId
          : false
      );
      frameCamera(last.lat, last.lng, 1.24, true);
      return prev.slice(0, -1);
    });
  }, [room, lockedIn, currentRoundSpec, frameCamera]);

  const handleResetRound = useCallback(() => {
    if (
      !world ||
      !room ||
      room.mode !== "efficient" ||
      !currentRoundSpec ||
      lockedIn
    ) {
      return;
    }
    quickTransitRef.current = null;
    const wm = world.world;
    const startCity = wm.cities[currentRoundSpec.startCityId];
    const startPid = wm.getCityOwnerAt(startCity.id, currentRoundSpec.startJdn);
    const pName = getPolityDisplayName(wm, startPid);
    const startCityName = getCityDisplayName(
      startCity,
      currentRoundSpec.startJdn
    );
    const startText = `${startCityName}, ${pName}`;
    const initPt: CompactPathPoint = {
      lat: startCity.lat,
      lng: startCity.lng,
      jdn: currentRoundSpec.startJdn,
      medium: "land",
      pawnState: "stagecoach",
      polityId: startPid,
      cityId: startCity.id,
      event: startText,
    };
    const initChr: ChronicleEntry = {
      kind: "arrival",
      text: startText,
      jdn: currentRoundSpec.startJdn,
      lat: startCity.lat,
      lng: startCity.lng,
      medium: "land",
      pawnState: "stagecoach",
      polityId: startPid,
      cityId: startCity.id,
    };

    physicsRef.current = {
      lat: startCity.lat,
      lng: startCity.lng,
      bearingRad: 0,
      landKm: 0,
      seaKm: 0,
      wanderPoints: 0,
      sailPoints: 0,
      settlePoints: 0,
      totalPoints: 0,
      currentCityId: startCity.id,
      trail: [initPt],
      summarySteps: [startText],
      chronicle: [initChr],
    };
    livePawnRef.current = {
      ...livePawnRef.current,
      lat: startCity.lat,
      lng: startCity.lng,
      bearingRad: 0,
      pawnState: "stagecoach",
      speedRatio: 0,
    };
    setJourneyJdn(currentRoundSpec.startJdn);
    setScoutJdn(null);
    setHudLat(startCity.lat);
    setHudLng(startCity.lng);
    setMedium("land");
    setPawnState("stagecoach");
    setIsSettledInCity(false);
    setPolityId(startPid);
    setCurrentCityId(startCity.id);
    setSelection({ kind: "none" });
    setPlayerMode("wander");
    setIsHoveringSettle(false);
    setDaysElapsed(0);
    setLandKm(0);
    setSeaKm(0);
    setWanderPoints(0);
    setSailPoints(0);
    setSettlePoints(0);
    setTotalPoints(0);
    setTrail([initPt]);
    setSummarySteps([startText]);
    setChronicle([initChr]);
    setUndoStack([]);
    setReachedDest(false);
    departedCityIdRef.current = startCity.id;
    frameCamera(startCity.lat, startCity.lng, 1.22, true);
    showToast("Reset to starting city.");
  }, [world, room, currentRoundSpec, lockedIn, frameCamera, showToast]);

  // Ctrl+Z Undo shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        handleUndo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleUndo]);

  const currentEnclaveRegions = useMemo<Set<number> | null>(() => {
    if (!world || !room || room.status !== "playing" || polityId <= 0) {
      return null;
    }
    const wm = world.world;
    const city =
      currentCityId !== null ? wm.cities[currentCityId] : null;
    let startRid =
      city && wm.getCityOwnerAt(city.id, journeyJdn) === polityId
        ? city.regionId
        : wm.findRegionAt(hudLng, hudLat);
    if (startRid < 0 || wm.getRegionOwnerAt(startRid, journeyJdn) !== polityId) {
      const near = wm.findNearestAuthorizedPoint(
        hudLng,
        hudLat,
        polityId,
        journeyJdn
      );
      if (near) startRid = near.regionId;
    }
    if (startRid < 0) return null;
    return wm.getEnclaveRegionSet(startRid, polityId, journeyJdn);
  }, [world, room, journeyJdn, polityId, currentCityId, hudLat, hudLng]);

  const handleRecenterPlayer = useCallback(() => {
    if (!world || !room || room.status !== "playing") return;
    setScoutJdn(null);

    const wm = world.world;
    const ph = physicsRef.current;
    if (playerMode === "wander") {
      const encFrame = currentEnclaveRegions
        ? wm.computeRegionSetCameraFrame(currentEnclaveRegions)
        : null;
      frameCamera(
        ph.lat,
        ph.lng,
        encFrame ? Math.min(1.45, encFrame.cameraDist) : 1.32,
        true
      );
    } else if (playerMode === "sail") {
      const kf = wm.computePolityCameraFrame(polityId, journeyJdn);
      frameCamera(
        ph.lat,
        ph.lng,
        kf ? Math.min(2.35, kf.cameraDist) : 1.65,
        true
      );
    } else {
      frameCamera(ph.lat, ph.lng, 1.24, true);
    }
  }, [
    world,
    room,
    playerMode,
    journeyJdn,
    polityId,
    currentEnclaveRegions,
    frameCamera,
  ]);

  // =========================================================================
  // RADIAL ACTIONS WITH RAPID DOCKING TO EXACT CITY COORDINATES BEFORE MODEL SWITCH!
  // =========================================================================
  /**
   * Records a concise city arrival ("City, Country") ONLY when the player
   * actually switches operation mode at a city (wander/sail/settle) or reaches
   * the final destination — never when merely passing within a city's radius.
   */
  const recordCityArrivalEvent = useCallback(
    (
      city: WorldCity,
      atJdn: number,
      pId: number,
      atMedium: TravelMedium,
      atPawn: PawnVisualState
    ) => {
      if (!world) return;
      const wm = world.world;
      const ph = physicsRef.current;
      const lastChr = ph.chronicle[ph.chronicle.length - 1];
      if (
        lastChr &&
        lastChr.kind === "arrival" &&
        lastChr.cityId === city.id &&
        lastChr.jdn === atJdn
      ) {
        return;
      }
      const pName = getPolityDisplayName(wm, pId);
      const cityName = getCityDisplayName(city, atJdn);
      const text = `${cityName}, ${pName}`;
      ph.summarySteps.push(text);
      ph.chronicle.push({
        kind: "arrival",
        text,
        jdn: atJdn,
        lat: city.lat,
        lng: city.lng,
        medium: atMedium,
        pawnState: atPawn,
        polityId: pId,
        cityId: city.id,
      });
    },
    [world]
  );

  const handleEnterWanderMode = useCallback(() => {
    if (!world || !room || room.status !== "playing" || lockedIn) return;
    const wm = world.world;
    const ph = physicsRef.current;
    const city =
      ph.currentCityId !== null ? wm.cities[ph.currentCityId] : null;
    const wasSea = medium === "sea";

    if (wasSea && !city) {
      showToast("Sail within a port city's harbor zone before wandering overland.");
      return;
    }

    if (wasSea || playerMode !== "wander") {
      pushUndoSnapshot();
    }
    setScoutJdn(null);
    setIsHoveringSettle(false);
    setSelection({ kind: "none" });

    const finalizeWander = (rawLat: number, rawLng: number) => {
      const validPt = wm.findNearestAuthorizedPoint(
        rawLng,
        rawLat,
        polityId,
        journeyJdn
      );
      const targetLat = validPt ? validPt.lat : rawLat;
      const targetLng = validPt ? validPt.lng : rawLng;

      if (wasSea && city) {
        recordCityArrivalEvent(city, journeyJdn, polityId, "land", "stagecoach");
      }

      ph.lat = targetLat;
      ph.lng = targetLng;
      livePawnRef.current.lat = targetLat;
      livePawnRef.current.lng = targetLng;
      livePawnRef.current.pawnState = "stagecoach";
      livePawnRef.current.speedRatio = 0;

      setMedium("land");
      setPawnState("stagecoach");
      setIsSettledInCity(false);
      setPlayerMode("wander");
      syncPhysicsToReact();

      const startRid = validPt ? validPt.regionId : wm.findRegionAt(targetLng, targetLat);
      const encRegions =
        startRid >= 0
          ? wm.getEnclaveRegionSet(startRid, polityId, journeyJdn)
          : null;
      const encFrame =
        encRegions && encRegions.size > 0
          ? wm.computeRegionSetCameraFrame(encRegions)
          : null;
      if (encFrame) {
        frameCamera(encFrame.centerLat, encFrame.centerLng, encFrame.cameraDist, true);
      } else {
        frameCamera(targetLat, targetLng, 1.35, true);
      }
    };

    if (
      medium === "sea" &&
      city &&
      haversineKm(ph.lat, ph.lng, city.lat, city.lng) > 1.5
    ) {
      const landTarget =
        wm.findNearestAuthorizedPoint(city.lng, city.lat, polityId, journeyJdn) || {
          lat: city.lat,
          lng: city.lng,
        };
      const distKm = haversineKm(ph.lat, ph.lng, landTarget.lat, landTarget.lng);
      quickTransitRef.current = {
        fromLat: ph.lat,
        fromLng: ph.lng,
        toLat: landTarget.lat,
        toLng: landTarget.lng,
        prevLat: ph.lat,
        prevLng: ph.lng,
        kmSinceTrailPt: 0,
        startMs: performance.now(),
        durationMs: Math.max(360, Math.min(1250, distKm * 6.5)),
        transitPawn: "boat",
        medium: "sea",
        jdn: journeyJdn,
        polityId,
        finalCityId: city.id,
        onComplete: () => {
          finalizeWander(landTarget.lat, landTarget.lng);
        },
      };
      return;
    }

    if (
      medium === "land" &&
      wm.getPolityAtPoint(ph.lng, ph.lat, journeyJdn) === polityId
    ) {
      finalizeWander(ph.lat, ph.lng);
      return;
    }

    finalizeWander(city ? city.lat : ph.lat, city ? city.lng : ph.lng);
  }, [
    world,
    room,
    lockedIn,
    medium,
    journeyJdn,
    polityId,
    pushUndoSnapshot,
    recordCityArrivalEvent,
    syncPhysicsToReact,
    frameCamera,
    showToast,
  ]);

  const handleEnterSailMode = useCallback(() => {
    const ph = physicsRef.current;
    if (!world || !room || room.status !== "playing" || lockedIn) return;
    const wm = world.world;
    const city =
      ph.currentCityId !== null ? wm.cities[ph.currentCityId] : null;
    const wasLand = medium === "land";
    if (wasLand && (!city || !city.isPort)) {
      showToast("You must be at a portuar city to set sail.");
      return;
    }

    if (wasLand || playerMode !== "sail") {
      pushUndoSnapshot();
    }
    setScoutJdn(null);
    setIsHoveringSettle(false);
    setSelection({ kind: "none" });

    const finalizeSail = (waterLat: number, waterLng: number) => {
      if (wasLand && city) {
        recordCityArrivalEvent(city, journeyJdn, polityId, "sea", "boat");
      }
      ph.lat = waterLat;
      ph.lng = waterLng;
      livePawnRef.current.lat = waterLat;
      livePawnRef.current.lng = waterLng;
      livePawnRef.current.pawnState = "boat";
      livePawnRef.current.speedRatio = 0;

      setMedium("sea");
      setPawnState("boat");
      setIsSettledInCity(false);
      setPlayerMode("sail");
      syncPhysicsToReact();

      const kf = wm.computePolityCameraFrame(polityId, journeyJdn);
      if (kf) {
        frameCamera(kf.centerLat, kf.centerLng, kf.cameraDist, true);
      } else {
        frameCamera(waterLat, waterLng, 1.65, true);
      }
    };

    if (medium === "land" && city) {
      const harbor = findNearestHarborWater(city, world);
      const distKm = haversineKm(ph.lat, ph.lng, harbor.lat, harbor.lng);
      if (distKm > 1.5) {
        quickTransitRef.current = {
          fromLat: ph.lat,
          fromLng: ph.lng,
          toLat: harbor.lat,
          toLng: harbor.lng,
          prevLat: ph.lat,
          prevLng: ph.lng,
          kmSinceTrailPt: 0,
          startMs: performance.now(),
          durationMs: Math.max(360, Math.min(1250, distKm * 6.5)),
          transitPawn: "stagecoach",
          medium: "land",
          jdn: journeyJdn,
          polityId,
          finalCityId: city.id,
          onComplete: () => {
            finalizeSail(harbor.lat, harbor.lng);
          },
        };
        return;
      }
      finalizeSail(harbor.lat, harbor.lng);
      return;
    }

    finalizeSail(ph.lat, ph.lng);
  }, [
    world,
    room,
    lockedIn,
    medium,
    journeyJdn,
    polityId,
    pushUndoSnapshot,
    recordCityArrivalEvent,
    syncPhysicsToReact,
    frameCamera,
    showToast,
  ]);

  const handleEnterSettleMode = useCallback(() => {
    const ph = physicsRef.current;
    if (!world || !room || room.status !== "playing" || lockedIn) return;
    const wm = world.world;
    const city =
      ph.currentCityId !== null ? wm.cities[ph.currentCityId] : null;
    if (!city && medium === "sea") {
      showToast("Make landfall at a city to settle.");
      return;
    }

    setScoutJdn(null);
    setIsHoveringSettle(false);
    setSelection({ kind: "none" });

    const finalizeSettleMode = (targetLat: number, targetLng: number) => {
      ph.lat = targetLat;
      ph.lng = targetLng;
      livePawnRef.current.lat = targetLat;
      livePawnRef.current.lng = targetLng;
      livePawnRef.current.pawnState = "house";
      livePawnRef.current.speedRatio = 0;

      setMedium("land");
      setPawnState("house");
      setIsSettledInCity(Boolean(city));
      setPlayerMode("settle");
      syncPhysicsToReact();
      frameCamera(targetLat, targetLng, 1.28, true);
    };

    if (city && haversineKm(ph.lat, ph.lng, city.lat, city.lng) > 1.5) {
      pushUndoSnapshot();
      const distKm = haversineKm(ph.lat, ph.lng, city.lat, city.lng);
      quickTransitRef.current = {
        fromLat: ph.lat,
        fromLng: ph.lng,
        toLat: city.lat,
        toLng: city.lng,
        prevLat: ph.lat,
        prevLng: ph.lng,
        kmSinceTrailPt: 0,
        startMs: performance.now(),
        durationMs: Math.max(380, Math.min(1300, distKm * 6.5)),
        transitPawn: medium === "sea" ? "boat" : "stagecoach",
        medium,
        jdn: journeyJdn,
        polityId,
        finalCityId: city.id,
        onComplete: () => {
          finalizeSettleMode(city.lat, city.lng);
        },
      };
      return;
    }

    finalizeSettleMode(city ? city.lat : ph.lat, city ? city.lng : ph.lng);
  }, [
    world,
    room,
    lockedIn,
    medium,
    journeyJdn,
    polityId,
    pushUndoSnapshot,
    syncPhysicsToReact,
    frameCamera,
    showToast,
  ]);

  const handleConfirmSettle = useCallback(() => {
    const ph = physicsRef.current;
    if (
      !world ||
      !room ||
      room.status !== "playing" ||
      lockedIn ||
      playerMode !== "settle" ||
      !nextSettleEvent
    ) {
      return;
    }

    const wm = world.world;
    const ev = nextSettleEvent;
    const nextJdn = Math.max(journeyJdn, Math.min(wm.endJdn, ev.jdn));
    if (nextJdn <= journeyJdn) {
      return;
    }

    // Lock in the committed state (exit hover preview immediately so we display the committed date!)
    setIsHoveringSettle(false);
    pushUndoSnapshot();

    const addDays = nextJdn - journeyJdn;
    const nextDays = daysElapsed + addDays;
    const addPts = daysToTimePoints(nextDays) - daysToTimePoints(daysElapsed);

    let newPid = polityId;
    const city =
      ph.currentCityId !== null ? wm.cities[ph.currentCityId] : null;
    if (city) {
      const cPid = wm.getCityOwnerAt(city.id, nextJdn);
      if (cPid > 0) newPid = cPid;
      ph.lat = city.lat;
      ph.lng = city.lng;
    } else {
      const ptPid = wm.getPolityAtPoint(ph.lng, ph.lat, nextJdn);
      if (ptPid > 0) newPid = ptPid;
    }

    const oldName = getPolityDisplayName(wm, polityId);
    const newName = getPolityDisplayName(wm, newPid);
    const placeLabel = city ? getCityDisplayName(city, nextJdn) : "homestead";

    ph.settlePoints += addPts;
    ph.totalPoints += addPts;

    // Record city arrival before the settlement-end / country-switch event when settling in a city
    if (city) {
      recordCityArrivalEvent(city, journeyJdn, polityId, "land", "stagecoach");
    }

    const settleEndText = formatAtlasDate(nextJdn);
    const countryChanged = newPid !== polityId && oldName !== newName;
    const mergedText = countryChanged
      ? `${settleEndText}: ${oldName} → ${newName}`
      : settleEndText;

    ph.trail.push({
      lat: ph.lat,
      lng: ph.lng,
      jdn: nextJdn,
      medium: "land",
      pawnState: "house",
      polityId: newPid,
      cityId: city?.id,
      event: mergedText,
    });
    ph.summarySteps.push(mergedText);
    ph.chronicle.push({
      kind: countryChanged ? "country_switch" : "settlement_end",
      text: mergedText,
      jdn: nextJdn,
      lat: ph.lat,
      lng: ph.lng,
      medium: "land",
      pawnState: "house",
      polityId: newPid,
      cityId: city?.id,
    });

    setScoutJdn(null);
    setJourneyJdn(nextJdn);
    setPolityId(newPid);
    setDaysElapsed(nextDays);
    setIsSettledInCity(Boolean(city));
    setPawnState("house");
    livePawnRef.current.pawnState = "house";
    syncPhysicsToReact();

    if (countryChanged) {
      showToast(`${ev.title} — ${placeLabel} is now under ${newName}.`);
    } else {
      showToast(`Settled to ${settleEndText} (${ev.title}).`);
    }
  }, [
    world,
    room,
    lockedIn,
    playerMode,
    nextSettleEvent,
    journeyJdn,
    polityId,
    daysElapsed,
    pushUndoSnapshot,
    recordCityArrivalEvent,
    syncPhysicsToReact,
    showToast,
  ]);

  const handleCityArrival = useCallback(
    (
      city: WorldCity,
      arrJdn: number,
      newLandKm: number,
      newSeaKm: number,
      newPts: number,
      nextTrail: CompactPathPoint[],
      nextSteps: string[],
      nextChronicle: ChronicleEntry[]
    ) => {
      if (!room || !world || !currentRoundSpec) return;

      if (city.id === currentRoundSpec.destCityId) {
        setReachedDest(true);
        const roundedPts = Math.round(newPts);
        if (bestReachedPts === null || roundedPts < bestReachedPts) {
          setBestReachedPts(roundedPts);
        }
        const autoLock = room.mode !== "efficient";
        if (autoLock) setLockedIn(true);
        const cityName = getCityDisplayName(city, arrJdn);
        showToast(
          `Destination ${cityName} reached! Score: ${roundedPts.toLocaleString()} pts`
        );
        submitProgressToServer({
          reachedDestination: true,
          lockedIn: autoLock,
          daysElapsed,
          yearsElapsed: Number(daysToYears(daysElapsed).toFixed(2)),
          landKm: Math.round(newLandKm),
          seaKm: Math.round(newSeaKm),
          totalPoints: roundedPts,
          path: nextTrail,
          summarySteps: nextSteps,
          chronicle: nextChronicle,
        });
      }
    },
    [
      room,
      world,
      currentRoundSpec,
      bestReachedPts,
      daysElapsed,
      frameCamera,
      showToast,
      submitProgressToServer,
    ]
  );

  const rulesRef = useRef({
    world,
    room,
    destCityId: currentRoundSpec?.destCityId ?? null,
    journeyJdn,
    scoutJdn,
    medium,
    pawnState,
    polityId,
    lockedIn,
    playerMode,
  });
  rulesRef.current = {
    world,
    room,
    destCityId: currentRoundSpec?.destCityId ?? null,
    journeyJdn,
    scoutJdn,
    medium,
    pawnState,
    polityId,
    lockedIn,
    playerMode,
  };

  // =========================================================================
  // 60 FPS CONTINUOUS HELM STEERING + RAPID CITY TRANSIT + STRICT BORDERS!
  // =========================================================================
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let lastHudSyncAt = 0;
    let lastBlockedToastAt = 0;

    const loop = (now: number) => {
      rafId = requestAnimationFrame(loop);
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      // 1. Handle Rapid Boat/Coach Docking Transit to Exact City Coordinate!
      const qt = quickTransitRef.current;
      if (qt) {
        const rl = rulesRef.current;
        const ph = physicsRef.current;
        const t = Math.max(
          0,
          Math.min(1, (now - qt.startMs) / Math.max(1, qt.durationMs))
        );
        // Smooth ease-in-out cubic so docking glides naturally into the city
        const ease =
          t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
        let dLng = qt.toLng - qt.fromLng;
        if (dLng > 180) dLng -= 360;
        if (dLng < -180) dLng += 360;
        const curLat = qt.fromLat + (qt.toLat - qt.fromLat) * ease;
        let curLng = qt.fromLng + dLng * ease;
        if (curLng > 180) curLng -= 360;
        if (curLng < -180) curLng += 360;

        const brg = initialBearingRad(
          qt.fromLat,
          qt.fromLng,
          qt.toLat,
          qt.toLng
        );
        const stepDistKm = haversineKm(qt.prevLat, qt.prevLng, curLat, curLng);
        const onLandNow =
          rl.world && qt.medium === "sea"
            ? rl.world.world.isPointOnLand(curLng, curLat) &&
              rl.world.world.isPointInOpenCanal(curLng, curLat, qt.jdn) === null
            : qt.medium === "land";
        const effMed: TravelMedium =
          qt.medium === "sea" && !onLandNow ? "sea" : "land";
        const effPawn: PawnVisualState =
          effMed === "sea" ? "boat" : "stagecoach";

        // Account for actual docking distance & score honestly!
        if (stepDistKm > 0.01 && rl.world && rl.room) {
          if (effMed === "sea") {
            const seaInfo = seaPointsPerKm(rl.room.mode, curLat, curLng, brg);
            const pts = stepDistKm * seaInfo.ptsPerKm;
            ph.seaKm += stepDistKm;
            ph.sailPoints += pts;
            ph.totalPoints += pts;
          } else {
            const mult = landPointsPerKm(
              rl.room.mode,
              curLat,
              curLng,
              rl.world.world.terrainGrid
            );
            const pts = stepDistKm * mult;
            ph.landKm += stepDistKm;
            ph.wanderPoints += pts;
            ph.totalPoints += pts;
          }
          qt.kmSinceTrailPt += stepDistKm;
        }

        qt.prevLat = curLat;
        qt.prevLng = curLng;

        ph.lat = curLat;
        ph.lng = curLng;
        ph.bearingRad = brg;
        livePawnRef.current.lat = curLat;
        livePawnRef.current.lng = curLng;
        livePawnRef.current.bearingRad = brg;
        livePawnRef.current.pawnState = effPawn;
        livePawnRef.current.speedRatio = t < 1 ? 0.85 : 0;

        // Record intermediate docking waypoints into ph.trail so replay glides smoothly too!
        if (qt.kmSinceTrailPt >= 22 || t >= 1) {
          qt.kmSinceTrailPt = 0;
          ph.trail.push({
            lat: Number(curLat.toFixed(4)),
            lng: Number(curLng.toFixed(4)),
            jdn: qt.jdn,
            medium: effMed,
            pawnState: effPawn,
            polityId: qt.polityId,
            cityId: t >= 1 ? qt.finalCityId : undefined,
          });
        }

        if (now - lastHudSyncAt >= 90 || t >= 1) {
          lastHudSyncAt = now;
          syncPhysicsToReact();
        }

        if (t >= 1) {
          quickTransitRef.current = null;
          qt.onComplete();
        }
        return;
      }

      const rl = rulesRef.current;
      if (
        !rl.world ||
        !rl.room ||
        rl.room.status !== "playing" ||
        rl.lockedIn ||
        rl.playerMode === "settle"
      ) {
        livePawnRef.current.speedRatio = 0;
        return;
      }

      const helm = helmVecRef.current;
      const camHeadingOffset = livePawnRef.current.camHeadingRad || 0;
      // Keep pawn visually facing the selected compass heading even when stationary!
      if (rl.pawnState !== "house") {
        physicsRef.current.bearingRad = helm.bearingRad + camHeadingOffset;
        livePawnRef.current.bearingRad = helm.bearingRad + camHeadingOffset;
      }

      if (!helm.active || helm.thrust < 0.02) {
        livePawnRef.current.speedRatio = 0;
        return;
      }

      if (rl.scoutJdn !== null) setScoutJdn(null);
      setFollowPawn(true);

      const activePawn: PawnVisualState =
        rl.medium === "sea" ? "boat" : "stagecoach";
      if (rl.pawnState !== activePawn) {
        setPawnState(activePawn);
        setIsSettledInCity(false);
      }

      const desiredBearing = helm.bearingRad + camHeadingOffset;
      const strength = Math.min(1, helm.thrust);
      const ph = physicsRef.current;
      livePawnRef.current.pawnState = activePawn;

      const curAlt = livePawnRef.current.altitudeOut ?? 0.3;
      const zoomSpeedFactor =
        rl.medium === "land"
          ? Math.max(0.14, Math.min(1.3, curAlt / 0.36))
          : Math.max(0.1, Math.min(1.4, curAlt / 0.44));
      const baseSpeedKmPerSec =
        (rl.medium === "land" ? 150 : 270) * zoomSpeedFactor;
      const stepKm = baseSpeedKmPerSec * strength * dt;

      const wm = rl.world.world;
      const cities = wm.cities;
      const owners = wm.getOwnersAtJdn(rl.journeyJdn);
      const curRid = wm.findRegionAt(ph.lng, ph.lat);
      const activeCanalCuts = wm.getActiveCanalCutKeys(rl.journeyJdn);

      // STRICT AUTHORIZED REGION CHECK (O(1) spatial hash + dynamic canal cut gating!)
      const isNavigable = (candLat: number, candLng: number): boolean => {
        if (rl.medium === "land") {
          const nextRid = wm.findRegionAt(candLng, candLat);
          if (nextRid < 0 || owners[nextRid] !== rl.polityId) return false;
          if (curRid >= 0 && nextRid !== curRid) {
            const cutKey =
              curRid < nextRid ? `${curRid}:${nextRid}` : `${nextRid}:${curRid}`;
            if (activeCanalCuts.has(cutKey)) return false;
          }
          return true;
        } else {
          // Sea mode: allow open water OR anywhere inside an open maritime canal's navigable polyline!
          const nextRid = wm.findRegionAt(candLng, candLat);
          if (nextRid < 0) return true;
          return wm.isPointInOpenCanal(candLng, candLat, rl.journeyJdn) !== null;
        }
      };

      const candidateOffsets = [
        0, 0.18, -0.18, 0.38, -0.38, 0.62, -0.62, 0.88, -0.88, 1.12, -1.12,
      ];
      let movedPos: { lat: number; lng: number } | null = null;
      let actualStepKm = stepKm;
      let usedBearing = desiredBearing;

      for (const angOff of candidateOffsets) {
        const scale = angOff === 0 ? 1.0 : Math.cos(angOff * 0.6);
        const tryKm = stepKm * scale;
        const tryBrg = desiredBearing + angOff;
        const cand = stepLatLng(ph.lat, ph.lng, tryBrg, tryKm);
        if (isNavigable(cand.lat, cand.lng)) {
          movedPos = cand;
          actualStepKm = tryKm;
          usedBearing = tryBrg;
          break;
        }
      }

      // Coastal/border recovery: if the pawn currently sits slightly outside its region,
      // steer smoothly back onto the nearest valid territory point instead of blocking!
      if (!movedPos && rl.medium === "land" && !isNavigable(ph.lat, ph.lng)) {
        const nearestValid = wm.findNearestAuthorizedPoint(
          ph.lng,
          ph.lat,
          rl.polityId,
          rl.journeyJdn
        );
        if (nearestValid) {
          const distToValid = haversineKm(
            ph.lat,
            ph.lng,
            nearestValid.lat,
            nearestValid.lng
          );
          const escapeBrg = initialBearingRad(
            ph.lat,
            ph.lng,
            nearestValid.lat,
            nearestValid.lng
          );
          if (distToValid <= stepKm) {
            movedPos = nearestValid;
            actualStepKm = distToValid;
          } else {
            movedPos = stepLatLng(ph.lat, ph.lng, escapeBrg, stepKm);
            actualStepKm = stepKm;
          }
          usedBearing = escapeBrg;
        }
      }

      if (!movedPos) {
        livePawnRef.current.speedRatio = 0;
        if (now - lastBlockedToastAt > 2600) {
          lastBlockedToastAt = now;
          showToast(
            rl.medium === "land"
              ? "Border or coastline reached — settle in a city or sail from a seaport."
              : "Shoreline ahead — steer through open water/canals or dock at a highlighted port."
          );
        }
        return;
      }

      if (rl.room.mode === "efficient" && kmSinceSnapshotRef.current === 0) {
        pushUndoSnapshot();
      }
      kmSinceSnapshotRef.current += actualStepKm;
      if (kmSinceSnapshotRef.current >= 250) {
        kmSinceSnapshotRef.current = 0;
      }

      ph.lat = movedPos.lat;
      ph.lng = movedPos.lng;
      livePawnRef.current.lat = movedPos.lat;
      livePawnRef.current.lng = movedPos.lng;
      livePawnRef.current.bearingRad = usedBearing;
      livePawnRef.current.speedRatio = strength;

      if (rl.medium === "land") {
        const mult = landPointsPerKm(
          rl.room.mode,
          movedPos.lat,
          movedPos.lng,
          wm.terrainGrid
        );
        const pts = actualStepKm * mult;
        ph.landKm += actualStepKm;
        ph.wanderPoints += pts;
        ph.totalPoints += pts;
      } else {
        const seaInfo = seaPointsPerKm(
          rl.room.mode,
          movedPos.lat,
          movedPos.lng,
          usedBearing
        );
        const pts = actualStepKm * seaInfo.ptsPerKm;
        ph.seaKm += actualStepKm;
        ph.sailPoints += pts;
        ph.totalPoints += pts;
        if (now - lastHudSyncAt > 150) {
          setSeaCurrentInfo({
            ptsPerKm: seaInfo.ptsPerKm,
            currentName: seaInfo.currentName,
          });
        }
      }

      // 100 km City Detection Radius (strictly within the authorized country or sea!)
      const CITY_DETECTION_KM = 100;
      let hitCity: WorldCity | null = null;
      let bestDist = CITY_DETECTION_KM;

      for (let i = 0; i < cities.length; i++) {
        const c = cities[i];
        if (c.foundedJdn !== null && rl.journeyJdn < c.foundedJdn) continue;
        if (rl.medium === "sea" && !c.isPort) continue;
        if (owners[c.regionId] !== rl.polityId) continue;
        const d = haversineKm(movedPos.lat, movedPos.lng, c.lat, c.lng);
        if (d <= bestDist) {
          bestDist = d;
          hitCity = c;
        }
      }

      if (departedCityIdRef.current !== null) {
        const depCity = cities[departedCityIdRef.current];
        if (
          !depCity ||
          haversineKm(movedPos.lat, movedPos.lng, depCity.lat, depCity.lng) >
            106
        ) {
          departedCityIdRef.current = null;
        }
      }

      const prevCityId = ph.currentCityId;
      ph.currentCityId = hitCity ? hitCity.id : null;

      const lastPt = ph.trail[ph.trail.length - 1];
      const isDestHit = Boolean(hitCity && hitCity.id === rl.destCityId);
      if (
        !lastPt ||
        haversineKm(lastPt.lat, lastPt.lng, movedPos.lat, movedPos.lng) >= 28 ||
        (isDestHit && hitCity && hitCity.id !== prevCityId)
      ) {
        ph.trail.push({
          lat: Number(movedPos.lat.toFixed(4)),
          lng: Number(movedPos.lng.toFixed(4)),
          jdn: rl.journeyJdn,
          medium: rl.medium,
          pawnState: activePawn,
          polityId: rl.polityId,
          cityId: isDestHit ? hitCity?.id : undefined,
        });
      }

      if (
        hitCity &&
        hitCity.id !== prevCityId &&
        hitCity.id !== departedCityIdRef.current
      ) {
        departedCityIdRef.current = hitCity.id;
        livePawnRef.current.speedRatio = 0;

        if (isDestHit) {
          recordCityArrivalEvent(
            hitCity,
            rl.journeyJdn,
            rl.polityId,
            rl.medium,
            activePawn
          );
        }

        syncPhysicsToReact();
        lastHudSyncAt = now;

        handleCityArrival(
          hitCity,
          rl.journeyJdn,
          ph.landKm,
          ph.seaKm,
          ph.totalPoints,
          [...ph.trail],
          [...ph.summarySteps],
          [...ph.chronicle]
        );
      } else if (now - lastHudSyncAt >= 100) {
        lastHudSyncAt = now;
        syncPhysicsToReact();
      }
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [
    pushUndoSnapshot,
    recordCityArrivalEvent,
    showToast,
    syncPhysicsToReact,
    handleCityArrival,
  ]);

  // Visibility modes (player is ALWAYS active; inspecting a country or city filters the map cleanly!)
  // Hovering an event in Country/City popup shows ALL country borders (same as settling).
  // 1. Sail -> current country only + port cities
  // 2. Wander -> current landmass (enclave) of current country + its cities
  // 3. Settle -> full current world map (every country) + only current city
  // 4. Country selected -> hide every other country + show all cities in that country
  // 5. City selected -> show only that city's current country on the map + that city
  const countryVisibilityMode = useMemo<CountryVisibilityMode>(() => {
    if (hoveredEventJdn !== null) return "all_highlighted";
    if (room?.status === "finished") {
      return "all_highlighted";
    }
    if (selection.kind === "world") return "all_highlighted";
    if (selection.kind === "country") return "single_country_selected";
    if (selection.kind === "city") return "single_country_selected";
    if (!room || room.status !== "playing") return "all_highlighted";
    if (playerMode === "wander") return "enclave_only";
    if (playerMode === "sail") return "single_country_only";
    return "all_highlighted";
  }, [hoveredEventJdn, room, selection, playerMode]);

  const highlightedCityIds = useMemo<Set<number>>(() => {
    const set = new Set<number>();
    if (!world) return set;
    const wm = world.world;

    if (room?.status === "finished") return set;

    // Hovering an event in Country/City popup: show all country borders cleanly (same as Settle!)
    if (hoveredEventJdn !== null) {
      if (room?.status === "playing" && currentCityId !== null) {
        set.add(currentCityId);
      }
      return set;
    }

    // 4. Clicking one country -> show ALL cities in that country (and no others)
    if (selection.kind === "country") {
      const owners = wm.getOwnersAtJdn(displayedJdn);
      for (const c of wm.cities) {
        if (
          owners[c.regionId] === selection.polityId &&
          (c.foundedJdn === null || displayedJdn >= c.foundedJdn)
        ) {
          set.add(c.id);
        }
      }
      return set;
    }

    // 6. Clicking a city -> show only that city (with its current country on the map)
    if (selection.kind === "city") {
      set.add(selection.cityId);
      return set;
    }

    // 7. Clicking empty continent/land in wander or sail -> show all countries (only current city)
    if (selection.kind === "world") {
      if (room?.status === "playing" && currentCityId !== null) {
        set.add(currentCityId);
      }
      return set;
    }

    if (!room || room.status !== "playing") return set;

    const owners = wm.getOwnersAtJdn(displayedJdn);

    // 2. Clicking Wander -> show cities on the current landmass (enclave) of the current country
    if (playerMode === "wander") {
      for (const c of wm.cities) {
        if (c.foundedJdn !== null && displayedJdn < c.foundedJdn) continue;
        if (owners[c.regionId] !== polityId) continue;
        if (!currentEnclaveRegions || currentEnclaveRegions.has(c.regionId)) {
          set.add(c.id);
        }
      }
      if (currentCityId !== null) set.add(currentCityId);
      return set;
    }

    // 1. Clicking Sail -> only show port cities of the current country
    if (playerMode === "sail") {
      for (const c of wm.cities) {
        if (
          c.isPort &&
          owners[c.regionId] === polityId &&
          (c.foundedJdn === null || displayedJdn >= c.foundedJdn)
        ) {
          set.add(c.id);
        }
      }
      if (currentCityId !== null && wm.cities[currentCityId]?.isPort) {
        set.add(currentCityId);
      }
      return set;
    }

    // 3. Clicking Settle -> show current world map without showing any city other than the current one
    if (currentCityId !== null) {
      set.add(currentCityId);
    }
    return set;
  }, [
    world,
    room,
    hoveredEventJdn,
    selection,
    displayedJdn,
    playerMode,
    currentCityId,
    polityId,
    currentEnclaveRegions,
  ]);

  const selectedCityId = selection.kind === "city" ? selection.cityId : null;
  const mapSelectedPolityId = useMemo<number | null>(() => {
    if (selection.kind === "country") return selection.polityId;
    if (selection.kind === "city" && world) {
      const pid = world.world.getCityOwnerAt(selection.cityId, displayedJdn);
      return pid > 0 ? pid : null;
    }
    return null;
  }, [selection, world, displayedJdn]);

  const selectedCityHasSmoke = Boolean(
    room?.status === "playing" &&
      selectedCityId !== null &&
      isSettledInCity &&
      currentCityId === selectedCityId
  );

  const handleSelectCity = useCallback(
    (city: WorldCity, moveCamera: boolean = true) => {
      setSelection({ kind: "city", cityId: city.id });
      if (moveCamera) {
        frameCamera(city.lat, city.lng, 1.65, false);
      }
    },
    [frameCamera]
  );

  const handleSelectCountry = useCallback(
    (pId: number, moveCamera: boolean = true) => {
      if (!world || pId <= 0) return;
      const wm = world.world;
      let targetJdn = displayedJdn;
      if (wm.getPolityRegionIdsAt(pId, targetJdn).length === 0) {
        const pol = wm.polities[pId];
        if (pol) {
          targetJdn = pol.firstJdn;
          if (!room || room.status === "lobby") {
            setPreviewJdn(targetJdn);
          } else if (room.status === "playing") {
            setScoutJdn(targetJdn === journeyJdn ? null : targetJdn);
          } else if (room.status === "reveal") {
            setJourneyJdn(targetJdn);
          }
        }
      }
      setSelection({ kind: "country", polityId: pId });
      if (moveCamera) {
        const kf = wm.computePolityCameraFrame(pId, targetJdn);
        if (kf) {
          frameCamera(kf.centerLat, kf.centerLng, kf.cameraDist, false);
        }
      }
    },
    [world, displayedJdn, room, journeyJdn, frameCamera]
  );

  const handleInspectChronicleEntry = useCallback(
    (entry: ChronicleEntry, idx: number) => {
      setActiveChronicleIdx(idx);
      if (room?.status === "playing") {
        setScoutJdn(entry.jdn === journeyJdn ? null : entry.jdn);
        if (entry.cityId !== undefined) {
          setSelection({ kind: "city", cityId: entry.cityId });
        } else {
          setSelection({ kind: "none" });
        }
        frameCamera(entry.lat, entry.lng, 1.22, false);
      } else if (room?.status === "reveal") {
        setReplayPlaybackState("idle");
        setJourneyJdn(entry.jdn);
        if (entry.polityId > 0) setPolityId(entry.polityId);
        setMedium(entry.medium);
        livePawnRef.current = {
          ...livePawnRef.current,
          lat: entry.lat,
          lng: entry.lng,
          bearingRad: 0,
          pawnState: entry.pawnState || "stagecoach",
          speedRatio: 0,
        };
        frameCamera(entry.lat, entry.lng, 1.28, false);
      }
    },
    [room?.status, journeyJdn, frameCamera]
  );

  // Room API Handlers
  const handleStartSolo = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          playerId,
          playerName,
          mode: selectedMode,
          autoStartSolo: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to start game");
      setRoom(data.room);
      if (data.serverNow) setServerClockOffsetMs(data.serverNow - Date.now());
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : "Error starting solo game");
    } finally {
      setBusy(false);
    }
  };

  const handleCreateRoom = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          playerId,
          playerName,
          mode: selectedMode,
          autoStartSolo: false,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create room");
      setRoom(data.room);
      if (data.serverNow) setServerClockOffsetMs(data.serverNow - Date.now());
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : "Error creating room");
    } finally {
      setBusy(false);
    }
  };

  const handleJoinRoom = async (code: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "join",
          code: code.trim().toUpperCase(),
          playerId,
          playerName,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to join room");
      const joinedRoom = data.room as RoomState;
      const self = joinedRoom.players.find((p) => p.id === playerId);
      if (self && self.name) {
        setPlayerName(self.name);
        if (typeof window !== "undefined") {
          window.localStorage.setItem("peregrinu_player_name", self.name);
        }
      }
      setRoom(joinedRoom);
      if (data.serverNow) setServerClockOffsetMs(data.serverNow - Date.now());
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : "Error joining room");
    } finally {
      setBusy(false);
    }
  };

  const handleSelectModeInLobby = async (mode: GameMode) => {
    setSelectedMode(mode);
    if (room && room.status === "lobby") {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: "set_mode", mode }));
        return;
      }
      const res = await fetch(`/api/rooms/${room.code}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set_mode", playerId, mode }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.room) setRoom(data.room);
      }
    }
  };

  const handleHostStartMatch = async () => {
    if (!room) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/rooms/${room.code}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "start",
          playerId,
          mode: room.mode,
        }),
      });
      const data = await res.json();
      if (data.room) setRoom(data.room);
      if (data.serverNow) setServerClockOffsetMs(data.serverNow - Date.now());
    } finally {
      setBusy(false);
    }
  };

  const handleNextRound = async () => {
    if (!room) return;
    try {
      const res = await fetch(`/api/rooms/${room.code}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "next_round", playerId }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.room) setRoom(data.room);
        if (data.serverNow) setServerClockOffsetMs(data.serverNow - Date.now());
      }
    } catch {
      // Ignore transient network hiccup
    }
  };

  const handleRematch = async () => {
    if (!room) return;
    initializedRoundKeyRef.current = "";
    revealTriggeredKeyRef.current = "";
    pushedBeforeExpiryRef.current = "";
    try {
      const res = await fetch(`/api/rooms/${room.code}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "rematch", playerId, mode: room.mode }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.room) setRoom(data.room);
        if (data.serverNow) setServerClockOffsetMs(data.serverNow - Date.now());
      }
    } catch {
      // Ignore transient network hiccup
    }
  };

  const revealPaths = useMemo<RenderedPathLine[]>(() => {
    if (!room || room.status !== "reveal" || !currentRoundSpec) return [];
    if (isReplayActive) {
      return [
        {
          id: replayingPathId || winningRevealPathId,
          label: replayingPathLabel,
          color: replayingPathColor,
          isBest: (replayingPathId || winningRevealPathId) === winningRevealPathId,
          points: cinematicTrail,
        },
      ];
    }
    const lines: RenderedPathLine[] = [
      {
        id: "best",
        label: "Reference Route",
        color: "#b8860b",
        isBest: winningRevealPathId === "best",
        points: currentRoundSpec.bestPath.path,
      },
    ];
    const subs = room.submissions[room.currentRound] || {};
    for (const sub of Object.values(subs)) {
      const isSelf = sub.playerId === playerId;
      lines.push({
        id: sub.playerId,
        label: sub.playerName,
        color: isSelf ? "#1f4b66" : sub.playerColor,
        isBest: sub.playerId === winningRevealPathId,
        isSelf,
        points: sub.path,
      });
    }
    return lines;
  }, [
    room,
    currentRoundSpec,
    isReplayActive,
    replayingPathId,
    winningRevealPathId,
    replayingPathLabel,
    replayingPathColor,
    cinematicTrail,
    playerId,
  ]);

  // Ordered run list for the Reveal Controller ring (Prev / Best / Next / Yours) with names & scores!
  // Lowest score wins: if a finished player beats the Reference Route, they take the #1 "Best" slot.
  const revealRunOrder = useMemo<
    { id: string; name: string; points: number }[]
  >(() => {
    if (!room || room.status !== "reveal" || !currentRoundSpec) return [];
    const refRun = {
      id: "best",
      name: "Reference",
      points: currentRoundSpec.bestPath.totalPoints,
      reached: true,
    };
    const playerRuns = Object.values(
      room.submissions[room.currentRound] || {}
    ).map((s) => ({
      id: s.playerId,
      name: s.playerName,
      points: s.totalPoints,
      reached: s.reachedDestination,
    }));
    return [refRun, ...playerRuns]
      .sort((a, b) => {
        if (a.points !== b.points) return a.points - b.points;
        // On tie, keep Reference ahead of players
        if (a.id === "best") return -1;
        if (b.id === "best") return 1;
        return 0;
      })
      .map(({ id, name, points }) => ({ id, name, points }));
  }, [room, currentRoundSpec]);

  const bestOverallRunId = revealRunOrder[0]?.id || "best";
  const activeRevealRunId = isReplayActive
    ? replayingPathId || bestOverallRunId
    : selectedPathId || bestOverallRunId;

  const activeRevealIdx = Math.max(
    0,
    revealRunOrder.findIndex((r) => r.id === activeRevealRunId)
  );
  const activeRevealRun = revealRunOrder[activeRevealIdx] || null;
  const activeRevealRunLabel = activeRevealRun
    ? activeRevealRun.id === playerId
      ? `${activeRevealRun.name} (You)`
      : activeRevealRun.name
    : "Reference";

  const hasOwnSubmission = Boolean(
    room &&
      room.status === "reveal" &&
      room.submissions[room.currentRound]?.[playerId]
  );

  const revealBestSlot: RevealSlotInfo | undefined = revealRunOrder[0]
    ? { name: revealRunOrder[0].name, points: revealRunOrder[0].points }
    : undefined;
  const revealOwnRun = revealRunOrder.find((r) => r.id === playerId);
  const revealYoursSlot: RevealSlotInfo | undefined = revealOwnRun
    ? { name: revealOwnRun.name, points: revealOwnRun.points }
    : { name: playerName, points: null };
  const revealPrevRun =
    revealRunOrder.length > 1
      ? revealRunOrder[
          (activeRevealIdx - 1 + revealRunOrder.length) % revealRunOrder.length
        ]
      : revealRunOrder[0];
  const revealNextRun =
    revealRunOrder.length > 1
      ? revealRunOrder[(activeRevealIdx + 1) % revealRunOrder.length]
      : revealRunOrder[0];
  const revealPrevSlot: RevealSlotInfo | undefined = revealPrevRun
    ? { name: revealPrevRun.name, points: revealPrevRun.points }
    : undefined;
  const revealNextSlot: RevealSlotInfo | undefined = revealNextRun
    ? { name: revealNextRun.name, points: revealNextRun.points }
    : undefined;

  const handleExitReplayToAllRoutes = useCallback(() => {
    setIsInitialOptimalIntro(false);
    setReplayPlaybackState("idle");
    setFollowPawn(false);
    setFloatingEvents([]);
    const pts = replayDataRef.current.pts;
    if (pts.length > 0) {
      setJourneyJdn(pts[pts.length - 1].jdn);
    }
  }, []);

  const handleSelectRevealRun = useCallback(
    (targetId: string) => {
      setIsInitialOptimalIntro(false);
      setSelectedPathId(targetId);
      setActiveChronicleIdx(null);
      if (replayPlaybackState !== "idle") {
        startPathReplay(targetId, false);
      } else {
        const found = revealPaths.find((r) => r.id === targetId);
        if (found && found.points.length > 0) {
          const lastP = found.points[found.points.length - 1];
          setJourneyJdn(lastP.jdn);
          setScoutJdn(null);
        }
      }
    },
    [replayPlaybackState, startPathReplay, revealPaths]
  );

  const handleCycleRevealRun = useCallback(
    (delta: number) => {
      if (revealRunOrder.length <= 1) return;
      const curIdx = Math.max(
        0,
        revealRunOrder.findIndex((r) => r.id === activeRevealRunId)
      );
      const nextIdx =
        (curIdx + delta + revealRunOrder.length) % revealRunOrder.length;
      handleSelectRevealRun(revealRunOrder[nextIdx].id);
    },
    [revealRunOrder, activeRevealRunId, handleSelectRevealRun]
  );

  const handleReplayToggle = useCallback(() => {
    if (replayPlaybackState === "playing") {
      setReplayPlaybackState("paused");
    } else if (replayPlaybackState === "paused") {
      setReplayPlaybackState("playing");
    } else {
      startPathReplay(selectedPathId || bestOverallRunId, false);
    }
  }, [replayPlaybackState, selectedPathId, bestOverallRunId, startPathReplay]);

  if (loadError) {
    return (
      <div
        id="load-error-screen"
        className="fixed inset-0 w-full h-full flex items-center justify-center p-6 text-center"
      >
        <div id="load-error-card" className="atlas-paper p-6 max-w-md">
          <h2 className="font-serif-atlas text-2xl font-bold text-[#8b261d] mb-2">
            Atlas Load Error
          </h2>
          <p className="text-sm text-[#574430]">{loadError}</p>
        </div>
      </div>
    );
  }

  if (!world || (!globeReady && (!room || room.status === "lobby"))) {
    // Non-blocking Local-First Lobby: never block LobbyOverlay behind a full-screen spinner!
    if (!room || room.status === "lobby") {
      return (
        <main
          id="peregrinu-game-root"
          className="fixed inset-0 w-full h-full overflow-hidden select-none bg-[#93bdd0]"
        >
          <LobbyOverlay
            room={room}
            playerId={playerId}
            playerName={playerName}
            onPlayerNameChange={handlePlayerNameChange}
            onRandomizeName={handleRandomizeName}
            worldReady={Boolean(world)}
            selectedMode={selectedMode}
            onSelectMode={handleSelectModeInLobby}
            initialJoinCode={initialUrlCode}
            busy={busy}
            errorMsg={errorMsg}
            onStartSolo={handleStartSolo}
            onCreateRoom={handleCreateRoom}
            onJoinRoom={handleJoinRoom}
            onHostStartMatch={handleHostStartMatch}
            onLeaveRoom={() => setRoom(null)}
          />
        </main>
      );
    }

    return (
      <div
        id="loading-screen"
        className="fixed inset-0 w-full h-full flex flex-col items-center justify-center bg-[#93bdd0]"
      >
        <div id="loading-card" className="atlas-paper px-8 py-6 text-center">
          <div className="w-8 h-8 border-2 border-[#8b261d] border-t-transparent animate-spin mx-auto mb-3" />
          <h2 className="font-serif-atlas text-2xl font-bold tracking-widest text-[#23170e]">
            PEREGRINU
          </h2>
          <p className="text-xs italic text-[#574430] mt-1">
            Finalizing cached historical atlas...
          </p>
        </div>
      </div>
    );
  }

  const wm = world.world;
  const startCity = currentRoundSpec
    ? wm.cities[currentRoundSpec.startCityId]
    : null;
  const destCity = currentRoundSpec
    ? wm.cities[currentRoundSpec.destCityId]
    : null;
  const destPolityId = destCity
    ? wm.getCityOwnerAt(destCity.id, displayedJdn)
    : -1;
  const destPolity = destPolityId > 0 ? wm.polities[destPolityId] : undefined;
  const playerPolity = polityId > 0 ? wm.polities[polityId] : undefined;
  const currentCity =
    currentCityId !== null ? wm.cities[currentCityId] : null;
  const selectedCityObj =
    selectedCityId !== null ? wm.cities[selectedCityId] : null;
  const selectedCountryObj =
    selection.kind === "country" && selection.polityId > 0
      ? wm.polities[selection.polityId]
      : null;

  const showStartPin = Boolean(
    room &&
      room.status !== "lobby" &&
      startCity &&
      currentCityId !== startCity.id &&
      haversineKm(hudLat, hudLng, startCity.lat, startCity.lng) > 100
  );

  // Mode capabilities (decoupled from city/country inspection!)
  const canWanderFromHere = Boolean(medium === "land" || currentCity !== null);
  const canSailFromHere = Boolean(
    medium === "sea" || (currentCity && currentCity.isPort)
  );
  const canSettleHere = Boolean(medium === "land" || currentCity !== null);

  const isCurrentPlayerHost = Boolean(
    room?.players.find((p) => p.id === playerId)?.isHost
  );

  const lockedPlayersCount =
    room && room.status === "playing"
      ? Object.values(room.submissions[room.currentRound] || {}).filter(
          (s) => s.lockedIn
        ).length
      : 0;

  const curTerrainMult = landPointsPerKm(
    room?.mode || selectedMode,
    hudLat,
    hudLng,
    wm.terrainGrid
  );

  const mm = String(Math.floor(remainingSec / 60)).padStart(2, "0");
  const ss = String(remainingSec % 60).padStart(2, "0");

  return (
    <main
      id="peregrinu-game-root"
      className="fixed inset-0 w-full h-full overflow-hidden select-none"
    >
      <Globe3D
        world={wm}
        precompiledMesh={world.meshBuffer}
        paused={!room || room.status === "lobby"}
        currentJdn={displayedJdn}
        mode={room?.mode || selectedMode}
        livePawnRef={livePawnRef}
        countryVisibilityMode={countryVisibilityMode}
        selectedPolityId={mapSelectedPolityId}
        playerPolityId={!room || room.status === "lobby" ? 0 : polityId}
        allowedEnclaveRegions={
          countryVisibilityMode === "enclave_only"
            ? currentEnclaveRegions
            : null
        }
        highlightedCityIds={highlightedCityIds}
        selectedCityId={selectedCityId}
        focusedCityId={focusedPopupCityId}
        currentCityId={
          !room || room.status !== "playing" ? null : currentCityId
        }
        isSettledInCity={Boolean(
          room && room.status === "playing" && isSettledInCity
        )}
        selectedCityHasSmoke={selectedCityHasSmoke}
        startCityId={
          room?.status === "lobby" || !room ? null : startCity?.id ?? null
        }
        showStartPin={showStartPin}
        destCityId={
          room?.status === "lobby" || !room ? null : destCity?.id ?? null
        }
        showPawn3D={Boolean(
          room &&
            (room.status === "playing" ||
              isReplayActive ||
              (room.status === "reveal" && activeChronicleIdx !== null))
        )}
        isPlayerSelected={Boolean(room && room.status === "playing")}
        liveTrail={room?.status === "playing" ? trail : []}
        revealPaths={revealPaths}
        isReplayPlaying={isReplayActive}
        replayRunSeq={replayRunSeq}
        floatingEvents={floatingEvents}
        selectedPathId={
          room?.status === "reveal" && !isReplayActive ? selectedPathId : null
        }
        followPawn={
          room?.status === "playing" || isReplayActive ? followPawn : false
        }
        onFollowChange={setFollowPawn}
        cameraFrameSignal={cameraFrameSignal}
        zoomSignal={zoomSignal}
        verticalCenterOffsetPx={
          room && (room.status === "playing" || room.status === "reveal")
            ? 108
            : 0
        }
        onClickPlayer={handleRecenterPlayer}
        onClickCity={(city) => handleSelectCity(city, false)}
        onClickCountry={(pid) => handleSelectCountry(pid, false)}
        onClickEmptyLand={() => {
          if (
            room?.status === "playing" &&
            (playerMode === "wander" || playerMode === "sail")
          ) {
            setSelection({ kind: "world" });
          } else {
            setSelection({ kind: "none" });
          }
        }}
        onClickEmpty={() => setSelection({ kind: "none" })}
        onSelectPath={(pid) => {
          setSelectedPathId(pid);
          setActiveChronicleIdx(null);
          const found = revealPaths.find((r) => r.id === pid);
          if (found && found.points.length > 0) {
            const lastP = found.points[found.points.length - 1];
            setJourneyJdn(lastP.jdn);
            setScoutJdn(null);
          }
        }}
      />

      {/* Top Gameplay HUD Bar (journey-stats-hud-card removed; stats live on the circular controller!) */}
      {room && room.status === "playing" && startCity && destCity && (
        <div
          id="top-hud-bar"
          className="pointer-events-none fixed top-3 inset-x-4 z-20 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-2"
        >
          <div
            id="mission-hud-card"
            className="pointer-events-auto justify-self-start max-w-full flex flex-wrap items-center gap-3 atlas-paper px-3.5 py-2"
          >
            <div>
              <div
                id="mission-meta-strip"
                className="flex items-center gap-2 text-[10px] uppercase tracking-widest font-bold text-[#7a644b]"
              >
                <span className="text-[#8b261d]">
                  Round {room.currentRound}/{room.totalRounds}
                </span>
                <span>·</span>
                <span>{room.mode}</span>
                <span>·</span>
                <span className="font-mono text-[#23170e]">
                  Salon {room.code} ({lockedPlayersCount}/{room.players.length})
                </span>
              </div>
              <div
                id="mission-route-strip"
                className="flex flex-wrap items-center gap-2 mt-0.5 text-sm"
              >
                <button
                  id="mission-start-city-button"
                  type="button"
                  onClick={() => handleSelectCity(startCity)}
                  className="font-serif-atlas font-bold text-[#2e5938] hover:underline cursor-pointer"
                >
                  {getCityDisplayName(startCity, currentRoundSpec!.startJdn)}
                </button>
                <span className="text-[#7a644b]">→</span>
                <button
                  id="mission-dest-city-button"
                  type="button"
                  onClick={() => handleSelectCity(destCity)}
                  className="font-serif-atlas font-bold text-[#8b261d] text-base hover:underline cursor-pointer"
                >
                  {getCityDisplayName(destCity, displayedJdn)}
                </button>
                {destPolity && (
                  <button
                    id="mission-dest-realm-button"
                    type="button"
                    onClick={() => handleSelectCountry(destPolity.id)}
                    className="inline-flex items-center gap-1.5 text-xs bg-[#e6d6b0] border border-[#856b49] px-2 py-0.5 text-[#23170e] hover:border-[#23170e] cursor-pointer"
                  >
                    <span
                      className="w-2 h-2 border border-[#23170e]"
                      style={{ backgroundColor: destPolity.color }}
                    />
                    <span className="font-semibold">{destPolity.name}</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          <div
            id="round-status-hud-card"
            className="pointer-events-auto flex items-center gap-3 atlas-paper px-3.5 py-2"
          >
            <div
              id="round-timer-display"
              className={`flex items-center gap-1.5 font-mono text-lg font-extrabold ${
                remainingSec <= 30
                  ? "text-[#8b261d] animate-pulse"
                  : "text-[#23170e]"
              }`}
            >
              <Timer className="w-4 h-4 text-[#8b261d]" />
              <span>
                {mm}:{ss}
              </span>
            </div>

            <div className="h-6 w-px bg-[#856b49]/50" />

            {/* Clean Current Atlas Date HUD Badge (shows Event Preview ONLY on hover!) */}
            <div id="current-date-hud-badge" className="text-left text-xs">
              <div className="flex items-center gap-1 text-[10px] text-[#7a644b] uppercase tracking-wider font-bold">
                <Calendar className="w-3 h-3 text-[#8b261d]" />
                <span>
                  {hoveredEventJdn !== null ||
                  (playerMode === "settle" &&
                    isHoveringSettle &&
                    nextSettleEvent)
                    ? "Event Preview"
                    : scoutJdn !== null
                      ? "Inspecting Date"
                      : "Current Date"}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="font-serif-atlas text-base font-bold text-[#23170e]">
                  {formatAtlasDate(displayedJdn)}
                </span>
                {scoutJdn !== null && scoutJdn !== journeyJdn && (
                  <button
                    id="return-to-journey-date-button"
                    type="button"
                    onClick={handleRecenterPlayer}
                    className="atlas-btn px-1.5 py-0.5 text-[10px] font-bold uppercase cursor-pointer"
                  >
                    Return
                  </button>
                )}
              </div>
            </div>

            <div className="h-6 w-px bg-[#856b49]/50" />

            <button
              id="current-realm-hud-button"
              type="button"
              onClick={() => handleSelectCountry(polityId)}
              className="text-left text-xs hover:underline cursor-pointer"
              title="Click to inspect your current country"
            >
              <div className="text-[10px] text-[#7a644b] uppercase tracking-wider font-bold">
                Current Realm
              </div>
              <div className="flex items-center gap-1.5 font-bold text-[#23170e]">
                <span
                  className="w-2.5 h-2.5 border border-[#23170e] shrink-0"
                  style={{
                    backgroundColor: playerPolity?.color || "#8c7a5b",
                  }}
                />
                <span className="truncate max-w-[140px]">
                  {getPolityDisplayName(wm, polityId)}
                </span>
              </div>
            </button>
          </div>
          <div aria-hidden="true" />
        </div>
      )}

      {/* Live Interactive Chronicle Drawer */}
      {room && room.status === "playing" && showLiveChronicle && (
        <div
          id="live-chronicle-drawer"
          className="pointer-events-auto fixed top-20 left-4 sm:left-5 z-30 w-[min(23rem,calc(100vw-2rem))] atlas-paper p-4 max-h-[calc(100dvh-13rem)] flex flex-col"
        >
          <div
            id="live-chronicle-header"
            className="flex items-center justify-between border-b border-[#856b49]/50 pb-2 mb-2"
          >
            <h4 className="font-serif-atlas text-lg font-bold text-[#23170e]">
              Chronicle of Movements & Settlements
            </h4>
            <button
              id="live-chronicle-close-button"
              type="button"
              onClick={() => setShowLiveChronicle(false)}
              className="atlas-btn p-1 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div
            id="live-chronicle-list"
            className="flex-1 overflow-y-auto space-y-1.5 pr-1 text-xs"
          >
            {normalizeChronicleEntries(chronicle, wm).map((entry, idx) => (
              <button
                key={idx}
                id={`live-chronicle-entry-${idx}`}
                data-component="live-chronicle-entry"
                type="button"
                onClick={() => handleInspectChronicleEntry(entry, idx)}
                className={`w-full text-left px-2.5 py-1.5 border transition cursor-pointer ${
                  activeChronicleIdx === idx
                    ? "bg-[#e3d0a4] border-2 border-[#8b261d] font-semibold"
                    : "bg-[#faf5e8] border-[#856b49]/60 hover:border-[#59432a]"
                }`}
              >
                {entry.text}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Adventurer Telemetry */}
      {room && room.status === "playing" && room.mode === "adventurer" && (
        <div
          id="adventurer-telemetry-hud"
          className="pointer-events-none fixed bottom-5 left-16 z-20"
        >
          {medium === "land" ? (
            <div
              id="adventurer-terrain-badge"
              className="flex items-center gap-2 atlas-paper-subtle px-3 py-1.5 text-xs"
            >
              <Mountain className="w-4 h-4 text-[#8b261d]" />
              <span>
                Terrain: <strong>{curTerrainMult.toFixed(1)} pts/km</strong>
              </span>
            </div>
          ) : (
            <div
              id="adventurer-sea-badge"
              className="flex items-center gap-2 atlas-paper-subtle px-3 py-1.5 text-xs"
            >
              <Waves className="w-4 h-4 text-[#1f4b66]" />
              <span>
                Sea: <strong>{seaCurrentInfo.ptsPerKm.toFixed(2)} pts/km</strong>{" "}
                {seaCurrentInfo.currentName
                  ? `(${seaCurrentInfo.currentName})`
                  : ""}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Toast */}
      {toastMsg && (
        <div
          id="toast-notification-container"
          className="pointer-events-none fixed top-20 inset-x-0 z-40 flex justify-center px-4"
        >
          <div
            id="toast-notification"
            className="atlas-paper px-4 py-2 text-xs font-bold text-[#23170e]"
          >
            {toastMsg}
          </div>
        </div>
      )}

      {/* Left-Side Camera Controls */}
      <div
        id="map-controls-bar"
        className="pointer-events-auto fixed bottom-5 left-5 z-20 flex flex-col gap-1.5"
      >
        <button
          id="zoom-in-hud-button"
          type="button"
          onClick={() =>
            setZoomSignal((z) => ({ seq: z.seq + 1, delta: -0.25 }))
          }
          className="w-9 h-9 atlas-btn flex items-center justify-center cursor-pointer"
          title="Zoom In"
        >
          <Plus className="w-4 h-4" />
        </button>
        <button
          id="zoom-out-hud-button"
          type="button"
          onClick={() =>
            setZoomSignal((z) => ({ seq: z.seq + 1, delta: 0.25 }))
          }
          className="w-9 h-9 atlas-btn flex items-center justify-center cursor-pointer"
          title="Zoom Out"
        >
          <Minus className="w-4 h-4" />
        </button>
        {room && (
          <button
            id="exit-to-menu-hud-button"
            type="button"
            onClick={() => {
              setRoom(null);
              setSelection({ kind: "none" });
              setScoutJdn(null);
              initializedRoundKeyRef.current = "";
              revealTriggeredKeyRef.current = "";
            }}
            className="w-9 h-9 atlas-btn flex items-center justify-center hover:text-[#8b261d] cursor-pointer"
            title="Exit to Title Atlas"
          >
            <LogOut className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Lobby Atlas Date Badge & Local Map Editor Link */}
      {(!room || room.status === "lobby") && (
        <div
          id="lobby-date-badge"
          className="pointer-events-auto fixed bottom-5 right-5 z-20 flex items-center gap-2 atlas-paper px-3 py-1.5 text-xs"
        >
          <Calendar className="w-3.5 h-3.5 text-[#8b261d]" />
          <span className="font-serif-atlas font-bold text-[#23170e]">
            {formatAtlasDate(previewJdn)}
          </span>
          <div className="h-4 w-px bg-[#856b49]/50" />
          <a
            id="open-map-editor-link"
            href="/editor"
            className="inline-flex items-center gap-1 font-bold text-[#1f4b66] hover:underline"
          >
            <MapIcon className="w-3.5 h-3.5" />
            <span>Map Editor</span>
          </a>
        </div>
      )}

      {/* Selected City Popup */}
      {selectedCityObj && (
        <CityInfoPopup
          city={selectedCityObj}
          world={wm}
          displayedJdn={displayedJdn}
          roundStartJdn={
            !room || room.status === "lobby"
              ? previewJdn
              : currentRoundSpec?.startJdn ?? journeyJdn
          }
          currentDateJdn={
            !room || room.status === "lobby" ? previewJdn : journeyJdn
          }
          onHoverEventJdn={setHoveredEventJdn}
          onSelectCountry={handleSelectCountry}
          onClose={() => {
            setHoveredEventJdn(null);
            setSelection({ kind: "none" });
          }}
        />
      )}

      {/* Selected Country Popup */}
      {selectedCountryObj && (
        <CountryInfoPopup
          polity={selectedCountryObj}
          world={wm}
          displayedJdn={displayedJdn}
          roundStartJdn={
            !room || room.status === "lobby"
              ? previewJdn
              : currentRoundSpec?.startJdn ?? journeyJdn
          }
          currentDateJdn={
            !room || room.status === "lobby" ? previewJdn : journeyJdn
          }
          onHoverEventJdn={setHoveredEventJdn}
          onFocusCity={(city) => {
            setFocusedPopupCityId(city.id);
            frameCamera(city.lat, city.lng, 1.15, false);
          }}
          onClose={() => {
            setHoveredEventJdn(null);
            setSelection({ kind: "none" });
          }}
        />
      )}

      {/* Unified Bottom-Center Circular Main Controller (Playing & Reveal!) */}
      {room && room.status === "playing" && (
        <MainController
          variant="playing"
          playerMode={playerMode}
          canWander={canWanderFromHere}
          canSail={canSailFromHere}
          canSettle={canSettleHere}
          controlsDisabled={lockedIn}
          wanderPoints={wanderPoints}
          sailPoints={sailPoints}
          settlePoints={settlePoints}
          totalPoints={totalPoints}
          nextSettleEvent={nextSettleEvent}
          isHoveringSettle={isHoveringSettle}
          polityName={getPolityDisplayName(wm, polityId)}
          onVectorChange={(v) => {
            helmVecRef.current = v;
          }}
          onSelectWander={handleEnterWanderMode}
          onSelectSail={handleEnterSailMode}
          onSelectSettle={handleEnterSettleMode}
          onRecenter={handleRecenterPlayer}
          onHoverSettleChange={setIsHoveringSettle}
          onConfirmSettle={handleConfirmSettle}
          leftSlot={
            <div
              id="playing-controller-left-dock"
              className="atlas-paper p-2 flex flex-col gap-1.5 shadow-md min-w-[116px]"
            >
              <button
                id="chronicle-hud-button"
                type="button"
                onClick={() => setShowLiveChronicle((v) => !v)}
                className={`w-full px-2.5 py-1.5 text-xs font-bold flex items-center justify-center gap-1.5 border cursor-pointer whitespace-nowrap ${
                  showLiveChronicle
                    ? "bg-[#8b261d] text-[#f9f3e5] border-[#4a110c]"
                    : "atlas-btn"
                }`}
              >
                <BookOpen className="w-3.5 h-3.5 shrink-0" />
                <span>Chronicle</span>
              </button>

              {room.mode === "efficient" ? (
                <div className="flex items-center gap-1.5">
                  <button
                    id="undo-hud-button"
                    type="button"
                    disabled={undoStack.length === 0 || lockedIn}
                    onClick={handleUndo}
                    className="flex-1 atlas-btn px-2 py-1.5 text-xs font-bold flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <Undo2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Undo</span>
                  </button>
                  <button
                    id="reset-round-hud-button"
                    type="button"
                    disabled={lockedIn}
                    onClick={handleResetRound}
                    className="atlas-btn px-2 py-1.5 text-xs font-bold flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
                    title="Retry round from starting city"
                  >
                    <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                    <span>Retry</span>
                  </button>
                </div>
              ) : (
                <span
                  id="no-undo-hud-badge"
                  className="text-center text-[10px] uppercase tracking-wider font-bold text-[#8b261d] bg-[#8b261d]/10 border border-[#8b261d]/50 px-2 py-1"
                >
                  No Undo
                </span>
              )}
            </div>
          }
          rightSlot={
            <div
              id="playing-controller-right-dock"
              className="atlas-paper p-2 flex flex-col gap-1.5 shadow-md"
            >
              {(reachedDest || bestReachedPts !== null) && !lockedIn && (
                <button
                  id="seal-route-hud-button"
                  type="button"
                  onClick={() => {
                    setLockedIn(true);
                    submitProgressToServer({
                      reachedDestination: true,
                      lockedIn: true,
                    });
                  }}
                  className="atlas-btn-primary px-3 py-2 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Seal Route (
                    {(
                      bestReachedPts ?? Math.round(totalPoints)
                    ).toLocaleString()}{" "}
                    pts)
                  </span>
                </button>
              )}

              {!reachedDest && bestReachedPts === null && !lockedIn && (
                <button
                  id="end-and-replay-hud-button"
                  type="button"
                  onClick={() => {
                    syncPhysicsToReact();
                    setLockedIn(true);
                    void submitProgressToServer({
                      reachedDestination: false,
                      lockedIn: true,
                      forceReplace: true,
                      endRound: isCurrentPlayerHost,
                    });
                  }}
                  className="atlas-btn px-3 py-2 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  title={
                    isCurrentPlayerHost
                      ? "End round for everyone now and start route replay & comparison"
                      : "End your expedition now and seal your current progress"
                  }
                >
                  <Flag className="w-3.5 h-3.5 text-[#8b261d] shrink-0" />
                  <span>
                    {isCurrentPlayerHost || room.players.length <= 1
                      ? "End & Replay"
                      : "End & Seal"}
                  </span>
                </button>
              )}

              {lockedIn && (
                <>
                  <span
                    id="route-sealed-hud-badge"
                    className="flex items-center gap-1.5 bg-[#2e5938]/15 border border-[#2e5938] text-[#2e5938] font-bold px-3 py-1.5 text-xs whitespace-nowrap"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Sealed</span>
                  </span>
                  {isCurrentPlayerHost && room.players.length > 1 && (
                    <button
                      id="host-force-end-replay-button"
                      type="button"
                      onClick={() => {
                        void submitProgressToServer({
                          lockedIn: true,
                          endRound: true,
                        });
                      }}
                      className="atlas-btn px-3 py-1.5 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      title="End the round for all players and start replay now"
                    >
                      <Flag className="w-3.5 h-3.5 text-[#8b261d] shrink-0" />
                      <span>End & Replay</span>
                    </button>
                  )}
                </>
              )}
            </div>
          }
        />
      )}

      {room && room.status === "reveal" && currentRoundSpec && (
        <MainController
          variant="reveal"
          replayState={replayPlaybackState}
          isOptimalIntroPlaying={isInitialOptimalIntro && isReplayActive}
          selectedRunLabel={activeRevealRunLabel}
          isBestSelected={activeRevealRunId === bestOverallRunId}
          isYoursSelected={activeRevealRunId === playerId}
          hasOwnSubmission={hasOwnSubmission}
          canCycleRuns={revealRunOrder.length > 1}
          bestSlot={revealBestSlot}
          nextSlot={revealNextSlot}
          yoursSlot={revealYoursSlot}
          prevSlot={revealPrevSlot}
          onSkipOptimalIntro={handleExitReplayToAllRoutes}
          onReplayToggle={handleReplayToggle}
          onReplayPrev={() => handleCycleRevealRun(-1)}
          onReplayNext={() => handleCycleRevealRun(1)}
          onReplayBest={() => handleSelectRevealRun(bestOverallRunId)}
          onReplayYours={() => {
            if (hasOwnSubmission) handleSelectRevealRun(playerId);
          }}
          rightSlot={
            !(isInitialOptimalIntro && isReplayActive) ? (
              <div
                id="reveal-controller-right-dock"
                className="atlas-paper p-2 shadow-md"
              >
                <button
                  id="reveal-next-round-button"
                  type="button"
                  onClick={handleNextRound}
                  className="atlas-btn-primary py-2.5 px-4 text-xs sm:text-sm font-serif-atlas font-bold uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-4 h-4 fill-current shrink-0" />
                  <span>
                    {room.currentRound >= room.totalRounds
                      ? "Open Final Match Standings"
                      : room.players.find((p) => p.id === playerId)?.isHost
                        ? `Commence Round ${room.currentRound + 1} of ${room.totalRounds}`
                        : `Ready for Round ${room.currentRound + 1}`}
                  </span>
                </button>
              </div>
            ) : undefined
          }
        />
      )}

      {/* Lobby Overlay */}
      {(!room || room.status === "lobby") && (
        <LobbyOverlay
          room={room}
          playerId={playerId}
          playerName={playerName}
          onPlayerNameChange={handlePlayerNameChange}
          onRandomizeName={handleRandomizeName}
          worldReady={Boolean(world)}
          selectedMode={selectedMode}
          onSelectMode={handleSelectModeInLobby}
          initialJoinCode={initialUrlCode}
          busy={busy}
          errorMsg={errorMsg}
          onStartSolo={handleStartSolo}
          onCreateRoom={handleCreateRoom}
          onJoinRoom={handleJoinRoom}
          onHostStartMatch={handleHostStartMatch}
          onLeaveRoom={() => setRoom(null)}
        />
      )}

      {/* End-of-Round Reveal Overlay */}
      {room &&
        (room.status === "reveal" || room.status === "finished") &&
        currentRoundSpec && (
          <RevealOverlay
            room={room}
            world={wm}
            playerId={playerId}
            roundSpec={currentRoundSpec}
            isCinematicPlaying={isReplayActive}
            isOptimalIntroPlaying={isInitialOptimalIntro && isReplayActive}
            isReplayPaused={replayPlaybackState === "paused"}
            displayedJdn={displayedJdn}
            currentPolityId={polityId}
            replayingPathLabel={replayingPathLabel}
            selectedPathId={selectedPathId}
            activeChronicleIndex={activeChronicleIdx}
            onClickChronicleEntry={handleInspectChronicleEntry}
            onExitReplayToAllRoutes={handleExitReplayToAllRoutes}
            onRematch={handleRematch}
            onExitToMenu={() => {
              setRoom(null);
              setSelection({ kind: "none" });
              setScoutJdn(null);
              setIsInitialOptimalIntro(false);
              setReplayPlaybackState("idle");
              initializedRoundKeyRef.current = "";
              revealTriggeredKeyRef.current = "";
            }}
          />
        )}
    </main>
  );
}
