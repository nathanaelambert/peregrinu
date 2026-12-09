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
  Check,
  CheckCircle2,
  Compass,
  Crosshair,
  Flag,
  Home,
  Hourglass,
  LogOut,
  Minus,
  Mountain,
  Plus,
  RotateCcw,
  Ship,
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
import MobileJoystick, { HelmVector } from "./MobileJoystick";
import RevealOverlay from "./RevealOverlay";
import TimelineBar from "./TimelineBar";
import { normalizeChronicleEntries } from "@/lib/chronicleFormat";
import { getCountryColor } from "@/lib/countryColors";
import { getKingdomDisplayName } from "@/lib/countryEras";
import {
  computeCurrentEnclave,
  computeKingdomCameraFrame,
  loadClientWorld,
  LoadedClientWorld,
} from "@/lib/clientDataLoader";
import {
  cityStateAtTick,
  haversineKm,
  initialBearingRad,
  landPointsPerKm,
  pointInRing,
  pointInSlice,
  seaPointsPerKm,
  stepLatLng,
  tickToDateInfo,
  TOTAL_TICKS,
} from "@/lib/geography";
import {
  ChronicleEntry,
  CompactPathPoint,
  GameMode,
  HistoricalCity,
  PawnVisualState,
  PhysicalLandPolygon,
  PlayerRoundSubmission,
  RoomState,
  TerritorySlice,
  TravelMedium,
} from "@/lib/types";

type ActiveSelection =
  | { kind: "player" }
  | { kind: "city"; cityId: number }
  | { kind: "country"; kingdomId: string }
  | { kind: "none" };

type SavedPlayerAction =
  | { mode: "menu" }
  | { mode: "wander"; moving: boolean }
  | { mode: "sail"; moving: boolean }
  | { mode: "settle"; targetTick: number };

interface JourneySnapshot {
  tick: number;
  lat: number;
  lng: number;
  bearingRad: number;
  medium: TravelMedium;
  pawnState: PawnVisualState;
  isSettledInCity: boolean;
  kingdomId: string;
  currentCityId: number | null;
  yearsElapsed: number;
  landKm: number;
  seaKm: number;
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
  tick: number;
  kingdomId: string;
  finalCityId?: number;
  onComplete: () => void;
}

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

function isPointOnPhysicalLand(
  lng: number,
  lat: number,
  tick: number,
  lands: PhysicalLandPolygon[]
): boolean {
  for (let i = 0; i < lands.length; i++) {
    const lp = lands[i];
    if (tick < lp.startTick || tick > lp.endTick) continue;
    const b = lp.bbox;
    if (lng < b[0] || lng > b[2] || lat < b[1] || lat > b[3]) continue;
    for (let p = 0; p < lp.rings.length; p++) {
      const poly = lp.rings[p];
      if (!poly.length) continue;
      if (pointInRing(lng, lat, poly[0])) {
        let inHole = false;
        for (let h = 1; h < poly.length; h++) {
          if (pointInRing(lng, lat, poly[h])) {
            inHole = true;
            break;
          }
        }
        if (!inHole) return true;
      }
    }
  }
  return false;
}

/** Checks if (lng, lat) lies inside any active territory polygon of `kingdomId` at `tick` */
function isPointInAuthorizedKingdom(
  lng: number,
  lat: number,
  kingdomId: string,
  tick: number,
  slices: TerritorySlice[]
): boolean {
  for (let i = 0; i < slices.length; i++) {
    const s = slices[i];
    if (
      s.kingdomId === kingdomId &&
      tick >= s.startTick &&
      tick <= s.endTick &&
      pointInSlice(lng, lat, s)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Finds the nearest valid point inside `kingdomId`'s territory polygon around (lat, lng).
 * Prevents coastal/border cities whose pin lies slightly outside the simplified country
 * polygon (e.g. Chalkida on the Euripus Strait) from trapping the stagecoach.
 */
function findNearestAuthorizedLandPoint(
  lat: number,
  lng: number,
  kingdomId: string,
  tick: number,
  slices: TerritorySlice[],
  preferredBearing?: number
): { lat: number; lng: number } | null {
  if (isPointInAuthorizedKingdom(lng, lat, kingdomId, tick, slices)) {
    return { lat, lng };
  }
  const baseBrg = preferredBearing ?? 0;
  const angleSteps = 36;
  for (const rKm of [1.5, 3, 5, 8, 12, 18, 28, 45, 70]) {
    for (let k = 0; k < angleSteps; k++) {
      // Check preferred direction first, fanning out symmetrically ±10 deg, ±20 deg, ...
      const idx = k === 0 ? 0 : k % 2 === 1 ? Math.ceil(k / 2) : -k / 2;
      const brg = baseBrg + (idx * Math.PI * 2) / angleSteps;
      const cand = stepLatLng(lat, lng, brg, rKm);
      if (
        isPointInAuthorizedKingdom(cand.lng, cand.lat, kingdomId, tick, slices)
      ) {
        return cand;
      }
    }
  }
  return null;
}

/** Finds nearest valid water coordinate just off `city` so embarking into a boat never places a boat on dry land */
function findNearestHarborWater(
  city: HistoricalCity,
  tick: number,
  world: LoadedClientWorld
): { lat: number; lng: number } {
  const hint = world.seaRouter.getHarborWaterPoint(city);
  if (!isPointOnPhysicalLand(hint[1], hint[0], tick, world.lands)) {
    return { lat: hint[0], lng: hint[1] };
  }
  if (!isPointOnPhysicalLand(city.lng, city.lat, tick, world.lands)) {
    return { lat: city.lat, lng: city.lng };
  }
  for (const rKm of [6, 14, 26, 42, 65, 88]) {
    for (let a = 0; a < 24; a++) {
      const brg = (a * Math.PI * 2) / 24;
      const cand = stepLatLng(city.lat, city.lng, brg, rKm);
      if (!isPointOnPhysicalLand(cand.lng, cand.lat, tick, world.lands)) {
        return cand;
      }
    }
  }
  return { lat: city.lat, lng: city.lng };
}

export default function PeregrinuGame() {
  const [world, setWorld] = useState<LoadedClientWorld | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [playerId, setPlayerId] = useState<string>("");
  const [playerName, setPlayerName] = useState<string>("Marco Polo");
  const [selectedMode, setSelectedMode] = useState<GameMode>("efficient");
  const [initialUrlCode, setInitialUrlCode] = useState<string>("");

  const [room, setRoom] = useState<RoomState | null>(null);
  const [serverClockOffsetMs, setServerClockOffsetMs] = useState<number>(0);
  const [busy, setBusy] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [previewTick, setPreviewTick] = useState<number>((1914 - 1886) * 4 + 2);
  const [scoutTick, setScoutTick] = useState<number | null>(null);
  const [journeyTick, setJourneyTick] = useState<number>((1914 - 1886) * 4 + 2);

  const [hudLat, setHudLat] = useState<number>(48.8566);
  const [hudLng, setHudLng] = useState<number>(2.3522);
  const [medium, setMedium] = useState<TravelMedium>("land");
  const [pawnState, setPawnState] = useState<PawnVisualState>("stagecoach");
  const [isSettledInCity, setIsSettledInCity] = useState<boolean>(false);
  const [kingdomId, setKingdomId] = useState<string>("220");
  const [currentCityId, setCurrentCityId] = useState<number | null>(null);

  const [selection, setSelection] = useState<ActiveSelection>({
    kind: "none",
  });
  const [playerAction, setPlayerAction] = useState<SavedPlayerAction>({
    mode: "menu",
  });

  const [yearsElapsed, setYearsElapsed] = useState<number>(0);
  const [landKm, setLandKm] = useState<number>(0);
  const [seaKm, setSeaKm] = useState<number>(0);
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
  const [isCinematicPlaying, setIsCinematicPlaying] = useState<boolean>(false);
  const [replayRunSeq, setReplayRunSeq] = useState<number>(0);
  const [replayingPathId, setReplayingPathId] = useState<string | null>("best");
  const [replayingPathLabel, setReplayingPathLabel] = useState<string>(
    "Optimal Historical Route"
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
    if (savedName) setPlayerName(savedName);

    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get("room");
    if (roomParam) setInitialUrlCode(roomParam.toUpperCase());

    loadClientWorld()
      .then((w) => setWorld(w))
      .catch((err) => {
        console.error(err);
        setLoadError(
          "Could not load historical datasets. Ensure build:data has generated /public/data."
        );
      });
  }, []);

  const handlePlayerNameChange = (nm: string) => {
    setPlayerName(nm);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("peregrinu_player_name", nm);
    }
  };

  const isPlayerEffectivelySelected = useMemo(() => {
    if (!room || room.status !== "playing") return false;
    if (selection.kind === "player") return true;
    if (
      selection.kind === "city" &&
      isSettledInCity &&
      currentCityId !== null &&
      selection.cityId === currentCityId
    ) {
      return true;
    }
    return false;
  }, [room, selection, isSettledInCity, currentCityId]);

  const displayedTick = useMemo(() => {
    if (!room || room.status === "lobby") return previewTick;
    if (scoutTick !== null) return scoutTick;
    if (
      isPlayerEffectivelySelected &&
      playerAction.mode === "settle" &&
      room.status === "playing"
    ) {
      return playerAction.targetTick;
    }
    return journeyTick;
  }, [
    room,
    previewTick,
    scoutTick,
    isPlayerEffectivelySelected,
    playerAction,
    journeyTick,
  ]);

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
    setTotalPoints(ph.totalPoints);
    setCurrentCityId(ph.currentCityId);
    setTrail([...ph.trail]);
    setSummarySteps([...ph.summarySteps]);
    setChronicle([...ph.chronicle]);
  }, []);

  const submitProgressToServer = useCallback(
    async (
      override: Partial<PlayerRoundSubmission> & { forceReplace?: boolean } = {}
    ) => {
      if (!room || room.status !== "playing" || !playerId) return;
      const ph = physicsRef.current;
      const payload: Partial<PlayerRoundSubmission> = {
        reachedDestination: override.reachedDestination ?? reachedDest,
        lockedIn: override.lockedIn ?? lockedIn,
        yearsElapsed: override.yearsElapsed ?? Number(yearsElapsed.toFixed(2)),
        landKm: Math.round(override.landKm ?? ph.landKm),
        seaKm: Math.round(override.seaKm ?? ph.seaKm),
        totalPoints: Math.round(override.totalPoints ?? ph.totalPoints),
        path: override.path ?? ph.trail,
        summarySteps: override.summarySteps ?? ph.summarySteps,
        chronicle: override.chronicle ?? ph.chronicle,
      };
      try {
        const res = await fetch(`/api/rooms/${room.code}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "submit",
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
    [room, playerId, reachedDest, lockedIn, yearsElapsed]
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
    const rKey = `${room.code}:R${room.currentRound}:${currentRoundSpec.startTick}`;
    if (initializedRoundKeyRef.current === rKey) return;
    initializedRoundKeyRef.current = rKey;

    const startCity = world.meta.cities[currentRoundSpec.startCityId];
    // Safety guard: if server world-meta.json was regenerated while this browser tab was open,
    // reload client world datasets immediately so client & server city IDs never disagree!
    const bp0 = currentRoundSpec.bestPath?.path?.[0];
    if (
      startCity &&
      bp0 &&
      haversineKm(startCity.lat, startCity.lng, bp0.lat, bp0.lng) > 250
    ) {
      initializedRoundKeyRef.current = "";
      loadClientWorld(true)
        .then((fresh) => setWorld(fresh))
        .catch(() => {});
      return;
    }

    const startSt = cityStateAtTick(startCity, currentRoundSpec.startTick);
    const kName = getKingdomDisplayName(
      startSt.k,
      currentRoundSpec.startTick,
      world.meta.kingdoms[startSt.k]?.name
    );

    const startText = `${startCity.name}, ${kName}`;
    const initPt: CompactPathPoint = {
      lat: startCity.lat,
      lng: startCity.lng,
      tick: currentRoundSpec.startTick,
      medium: "land",
      pawnState: "stagecoach",
      kingdomId: startSt.k,
      cityId: startCity.id,
      event: startText,
    };
    const initChr: ChronicleEntry = {
      kind: "arrival",
      text: startText,
      tick: currentRoundSpec.startTick,
      lat: startCity.lat,
      lng: startCity.lng,
      medium: "land",
      pawnState: "stagecoach",
      kingdomId: startSt.k,
      cityId: startCity.id,
    };

    physicsRef.current = {
      lat: startCity.lat,
      lng: startCity.lng,
      bearingRad: 0,
      landKm: 0,
      seaKm: 0,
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
    setJourneyTick(currentRoundSpec.startTick);
    setScoutTick(null);
    setHudLat(startCity.lat);
    setHudLng(startCity.lng);
    setMedium("land");
    setPawnState("stagecoach");
    setIsSettledInCity(false);
    setKingdomId(startSt.k);
    setCurrentCityId(startCity.id);
    setSelection({ kind: "player" });
    setPlayerAction({ mode: "menu" });
    setYearsElapsed(0);
    setLandKm(0);
    setSeaKm(0);
    setTotalPoints(0);
    setTrail([initPt]);
    setSummarySteps([startText]);
    setChronicle([initChr]);
    setUndoStack([]);
    setReachedDest(false);
    setLockedIn(false);
    setBestReachedPts(null);
    setIsCinematicPlaying(false);
    setFloatingEvents([]);
    setActiveChronicleIdx(null);
    departedCityIdRef.current = startCity.id;
    kmSinceSnapshotRef.current = 0;

    frameCamera(startCity.lat, startCity.lng, 1.22, true);
  }, [world, room, currentRoundSpec, frameCamera]);

  // Poll multiplayer room state
  useEffect(() => {
    if (!room || !playerId) return;
    const interval = setInterval(async () => {
      try {
        const res = await fetch(
          `/api/rooms/${room.code}?playerId=${encodeURIComponent(playerId)}`,
          { cache: "no-store" }
        );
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
        // Ignore transient poll error
      }
    }, 1500);
    return () => clearInterval(interval);
  }, [room?.code, playerId]);

  // Countdown timer
  const pushedBeforeExpiryRef = useRef<string>("");
  useEffect(() => {
    if (!room || room.status !== "playing" || !room.roundEndsAt) return;
    const timer = setInterval(() => {
      const nowServer = Date.now() + serverClockOffsetMs;
      const sec = Math.max(
        0,
        Math.ceil((room.roundEndsAt! - nowServer) / 1000)
      );
      setRemainingSec(sec);

      const expKey = `${room.code}:${room.currentRound}`;
      if (sec <= 2 && pushedBeforeExpiryRef.current !== expKey) {
        pushedBeforeExpiryRef.current = expKey;
        syncPhysicsToReact();
        submitProgressToServer();
      }
    }, 250);
    return () => clearInterval(timer);
  }, [room, serverClockOffsetMs, syncPhysicsToReact, submitProgressToServer]);

  // =========================================================================
  // UNIVERSAL ROUTE REPLAY (Optimal OR Any Player's Route, Even Incomplete!)
  // + Floating White Fading Chronicle Events Rising From Player on Globe!
  // =========================================================================
  const startPathReplay = useCallback(
    (targetPathId: string) => {
      if (!room || !currentRoundSpec) return;

      let rawPts: CompactPathPoint[] = [];
      let rawChr: ChronicleEntry[] = [];
      let label = "Optimal Historical Route";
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
                  tick: p?.tick ?? currentRoundSpec.startTick,
                  lat: p?.lat ?? 0,
                  lng: p?.lng ?? 0,
                  medium: p?.medium ?? "land",
                  pawnState: p?.pawnState ?? "stagecoach",
                  kingdomId: p?.kingdomId ?? "",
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

      const normalizedChr = normalizeChronicleEntries(rawChr, world?.meta);
      replayDataRef.current = { pts: validPts, chronicle: normalizedChr };
      const firstPt = validPts[0];
      livePawnRef.current = {
        ...livePawnRef.current,
        lat: firstPt.lat,
        lng: firstPt.lng,
        pawnState: firstPt.pawnState || (firstPt.medium === "sea" ? "boat" : "stagecoach"),
        speedRatio: 0,
      };
      setJourneyTick(firstPt.tick);
      if (firstPt.kingdomId) setKingdomId(firstPt.kingdomId);
      setMedium(firstPt.medium);
      setSelection({ kind: "none" });
      setScoutTick(null);
      setActiveChronicleIdx(null);
      setReplayingPathId(targetPathId);
      setReplayingPathLabel(label);
      setReplayingPathColor(color);
      setSelectedPathId(targetPathId);
      setCinematicTrail([firstPt]);
      setFloatingEvents([]);
      frameCamera(firstPt.lat, firstPt.lng, 1.5, true);
      setReplayRunSeq((seq) => seq + 1);
      setIsCinematicPlaying(true);
    },
    [room, currentRoundSpec, playerId, frameCamera]
  );

  useEffect(() => {
    if (!room || room.status !== "reveal" || !currentRoundSpec) return;
    const revKey = `${room.code}:R${room.currentRound}`;
    if (revealTriggeredKeyRef.current === revKey) return;
    revealTriggeredKeyRef.current = revKey;
    startPathReplay("best");
  }, [room, currentRoundSpec, startPathReplay]);

  useEffect(() => {
    if (!isCinematicPlaying) return;
    const { pts, chronicle: chrList } = replayDataRef.current;
    if (!pts || pts.length === 0) {
      setIsCinematicPlaying(false);
      return;
    }

    const spawnFloatingAt = (text: string, lat: number, lng: number) => {
      const id = floatingIdSeqRef.current++;
      setFloatingEvents((prev) => [
        ...prev.slice(-8),
        {
          id,
          text,
          lat,
          lng,
          spawnedAtMs: performance.now(),
          durationMs: 3800,
        },
      ]);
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
      setJourneyTick(only.tick);
      setCinematicTrail(pts);
      if (chrList[0]) {
        spawnFloatingAt(chrList[0].text, only.lat, only.lng);
      }
      const t = setTimeout(() => setIsCinematicPlaying(false), 2200);
      return () => clearTimeout(t);
    }

    let cancelled = false;
    let lastFrameNow: number | null = null;
    let travelElapsedMs = 0;
    let finishTimer: ReturnType<typeof setTimeout> | null = null;

    const segWeights: number[] = [];
    const cumWeights: number[] = [0];
    let totalWeight = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dKm = haversineKm(a.lat, a.lng, b.lat, b.lng);
      const dTicks = Math.abs(b.tick - a.tick);
      const w =
        dTicks > 0 && dKm < 25
          ? Math.min(2.6, 1.0 + dTicks * 0.06)
          : Math.max(0.05, Math.min(1.5, dKm / 620));
      segWeights.push(w);
      totalWeight += w;
      cumWeights.push(totalWeight);
    }
    if (totalWeight <= 0) totalWeight = 1;
    const durationMs = Math.min(16500, Math.max(5000, totalWeight * 1020));

    // Map each chronicle entry to its position along `pts` and group into city pause stops
    // so the camera and pawn pause at each city transition for easy reading.
    interface ReplayPauseStop {
      triggerW: number;
      ptIdx: number;
      lat: number;
      lng: number;
      tick: number;
      kingdomId: string;
      events: { text: string; fired: boolean }[];
      pauseDurationMs: number;
      completed: boolean;
    }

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
        const tickDiff = Math.abs(p.tick - ce.tick) * 80;
        const distKm = haversineKm(p.lat, p.lng, ce.lat, ce.lng);
        const cityBonus =
          ce.cityId !== undefined && p.cityId === ce.cityId ? -30 : 0;
        const sc = tickDiff + distKm + cityBonus;
        if (sc < bestScore) {
          bestScore = sc;
          bestPtIdx = pIdx;
        }
        if (tickDiff === 0 && distKm < 12) break;
      }
      lastMatchedPtIdx = bestPtIdx;
      const trigW = cumWeights[bestPtIdx] ?? 0;
      const matchedPt = pts[bestPtIdx] || pts[0];

      // ONLY pause the replay camera on significant settlement / border-change stops!
      // Non-settlement pass-through cities (e.g. wandering Hamburg -> Brussels -> sailing to Limbe)
      // float their label cleanly as the traveler passes through without stopping the replay.
      const isSignificantStop =
        ce.kind === "settlement_end" ||
        ce.kind === "country_switch" ||
        (!ce.kind &&
          (ce.pawnState === "house" ||
            ce.text.includes("→") ||
            ce.text.includes("->") ||
            ce.text.toLowerCase().includes("settled")));

      if (!isSignificantStop) {
        passThroughEvents.push({
          triggerW: trigW,
          lat: matchedPt.lat,
          lng: matchedPt.lng,
          text: ce.text,
          fired: false,
        });
        continue;
      }

      const prevStop = pauseStops[pauseStops.length - 1];
      // ONLY merge settlement events at the SAME location (< 35 km) AND SAME tick (<= 1 season)
      // so distinct cities or pre/post-settle years never collapse onto one frozen spot!
      if (
        prevStop &&
        Math.abs(ce.tick - prevStop.tick) <= 1 &&
        haversineKm(
          matchedPt.lat,
          matchedPt.lng,
          prevStop.lat,
          prevStop.lng
        ) < 35
      ) {
        prevStop.events.push({ text: ce.text, fired: false });
        prevStop.pauseDurationMs =
          2200 + Math.max(0, prevStop.events.length - 1) * 1100;
      } else {
        pauseStops.push({
          triggerW: trigW,
          ptIdx: bestPtIdx,
          lat: matchedPt.lat,
          lng: matchedPt.lng,
          tick: ce.tick,
          kingdomId: ce.kingdomId || matchedPt.kingdomId,
          events: [{ text: ce.text, fired: false }],
          pauseDurationMs: 2200,
          completed: false,
        });
      }
    }

    let activeStop: ReplayPauseStop | null = null;
    let pauseElapsedMs = 0;
    let lastSyncedTick = -1;
    let lastSyncedKingdom = "";
    let lastSyncedMedium: TravelMedium | null = null;

    const syncReplayHud = (
      nextTick: number,
      nextKingdom: string,
      nextMedium: TravelMedium
    ) => {
      if (nextTick !== lastSyncedTick) {
        lastSyncedTick = nextTick;
        setJourneyTick(nextTick);
      }
      if (nextKingdom && nextKingdom !== lastSyncedKingdom) {
        lastSyncedKingdom = nextKingdom;
        setKingdomId(nextKingdom);
      }
      if (nextMedium !== lastSyncedMedium) {
        lastSyncedMedium = nextMedium;
        setMedium(nextMedium);
      }
    };

    const stepAnim = (now: number) => {
      if (cancelled) return;
      if (lastFrameNow === null) lastFrameNow = now;
      const dtMs = Math.min(100, Math.max(0, now - lastFrameNow));
      lastFrameNow = now;

      if (activeStop) {
        pauseElapsedMs += dtMs;
        // Hold pawn and HUD strictly synchronized with this settlement stop while paused
        livePawnRef.current.lat = activeStop.lat;
        livePawnRef.current.lng = activeStop.lng;
        livePawnRef.current.speedRatio = 0;
        syncReplayHud(activeStop.tick, activeStop.kingdomId, "land");

        // Stagger multiple chronicle transitions at the same stop cleanly
        for (let eIdx = 0; eIdx < activeStop.events.length; eIdx++) {
          const ev = activeStop.events[eIdx];
          if (!ev.fired && pauseElapsedMs >= eIdx * 950) {
            ev.fired = true;
            spawnFloatingAt(ev.text, activeStop.lat, activeStop.lng);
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

      // Check if we reached the next city/transition stop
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
        setIsCinematicPlaying(false);
        return;
      }

      let dLng = p1.lng - p0.lng;
      if (dLng > 180) dLng -= 360;
      if (dLng < -180) dLng += 360;
      const curLat = p0.lat + (p1.lat - p0.lat) * segFrac;
      let curLng = p0.lng + dLng * segFrac;
      if (curLng > 180) curLng -= 360;
      if (curLng < -180) curLng += 360;

      const curTick = Math.round(p0.tick + (p1.tick - p0.tick) * segFrac);
      const segDistKm = haversineKm(p0.lat, p0.lng, p1.lat, p1.lng);
      const isSettlingSeg = p1.tick > p0.tick && segDistKm < 25;
      const isOnLandNow =
        world && p1.medium === "sea"
          ? isPointOnPhysicalLand(curLng, curLat, curTick, world.lands)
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
        pawnState: curPawnState,
        speedRatio: isSettlingSeg || activeStop ? 0 : 1,
      };

      // Sync React HUD state ONLY on actual tick/kingdom/medium changes (eliminates 60fps HUD lag!)
      const hudTick = activeStop ? activeStop.tick : curTick;
      const hudKingdom =
        activeStop?.kingdomId || (segFrac > 0.5 ? p1.kingdomId : p0.kingdomId);
      syncReplayHud(hudTick, hudKingdom, effectiveMedium);

      // Float non-blocking pass-through arrival labels without stopping the camera/pawn
      for (const pev of passThroughEvents) {
        if (!pev.fired && targetW + 1e-4 >= pev.triggerW) {
          pev.fired = true;
          spawnFloatingAt(pev.text, pev.lat, pev.lng);
        }
      }

      // Fire the first event immediately upon entering a significant settlement stop
      if (activeStop && activeStop.events[0] && !activeStop.events[0].fired) {
        activeStop.events[0].fired = true;
        spawnFloatingAt(activeStop.events[0].text, activeStop.lat, activeStop.lng);
      }

      if (tNorm < 1 || activeStop !== null) {
        requestAnimationFrame(stepAnim);
      } else {
        setCinematicTrail(pts);
        finishTimer = setTimeout(() => {
          if (!cancelled) {
            setIsCinematicPlaying(false);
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
  }, [isCinematicPlaying, replayRunSeq, world]);

  // Undo & Reset (Efficient mode)
  const pushUndoSnapshot = useCallback(() => {
    if (!room || room.mode !== "efficient") return;
    const ph = physicsRef.current;
    setUndoStack((prev) => [
      ...prev.slice(-60),
      {
        tick: journeyTick,
        lat: ph.lat,
        lng: ph.lng,
        bearingRad: ph.bearingRad,
        medium,
        pawnState,
        isSettledInCity,
        kingdomId,
        currentCityId: ph.currentCityId,
        yearsElapsed,
        landKm: ph.landKm,
        seaKm: ph.seaKm,
        totalPoints: ph.totalPoints,
        trail: [...ph.trail],
        summarySteps: [...ph.summarySteps],
        chronicle: [...ph.chronicle],
      },
    ]);
  }, [
    room,
    journeyTick,
    medium,
    pawnState,
    isSettledInCity,
    kingdomId,
    yearsElapsed,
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
      setJourneyTick(last.tick);
      setScoutTick(null);
      setHudLat(last.lat);
      setHudLng(last.lng);
      setMedium(last.medium);
      setPawnState(last.pawnState);
      setIsSettledInCity(last.isSettledInCity);
      setKingdomId(last.kingdomId);
      setCurrentCityId(last.currentCityId);
      setYearsElapsed(last.yearsElapsed);
      setLandKm(last.landKm);
      setSeaKm(last.seaKm);
      setTotalPoints(last.totalPoints);
      setTrail(last.trail);
      setSummarySteps(last.summarySteps);
      setChronicle(last.chronicle);
      setSelection({ kind: "player" });
      setPlayerAction({ mode: "menu" });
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
    const startCity = world.meta.cities[currentRoundSpec.startCityId];
    const startSt = cityStateAtTick(startCity, currentRoundSpec.startTick);
    const kName = getKingdomDisplayName(
      startSt.k,
      currentRoundSpec.startTick,
      world.meta.kingdoms[startSt.k]?.name
    );
    const startText = `${startCity.name}, ${kName}`;
    const initPt: CompactPathPoint = {
      lat: startCity.lat,
      lng: startCity.lng,
      tick: currentRoundSpec.startTick,
      medium: "land",
      pawnState: "stagecoach",
      kingdomId: startSt.k,
      cityId: startCity.id,
      event: startText,
    };
    const initChr: ChronicleEntry = {
      kind: "arrival",
      text: startText,
      tick: currentRoundSpec.startTick,
      lat: startCity.lat,
      lng: startCity.lng,
      medium: "land",
      pawnState: "stagecoach",
      kingdomId: startSt.k,
      cityId: startCity.id,
    };

    physicsRef.current = {
      lat: startCity.lat,
      lng: startCity.lng,
      bearingRad: 0,
      landKm: 0,
      seaKm: 0,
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
    setJourneyTick(currentRoundSpec.startTick);
    setScoutTick(null);
    setHudLat(startCity.lat);
    setHudLng(startCity.lng);
    setMedium("land");
    setPawnState("stagecoach");
    setIsSettledInCity(false);
    setKingdomId(startSt.k);
    setCurrentCityId(startCity.id);
    setSelection({ kind: "player" });
    setPlayerAction({ mode: "menu" });
    setYearsElapsed(0);
    setLandKm(0);
    setSeaKm(0);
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

  const currentEnclave = useMemo(() => {
    if (!world || !room || room.status !== "playing") return null;
    return computeCurrentEnclave(
      world.slices,
      journeyTick,
      kingdomId,
      hudLat,
      hudLng
    );
  }, [world, room, journeyTick, kingdomId, hudLat, hudLng]);

  const handleSelectPlayerAndRestore = useCallback(() => {
    if (!world || !room || room.status !== "playing") return;
    setScoutTick(null);
    setSelection({ kind: "player" });

    const ph = physicsRef.current;
    if (playerAction.mode === "wander") {
      const enc = computeCurrentEnclave(
        world.slices,
        journeyTick,
        kingdomId,
        ph.lat,
        ph.lng
      );
      frameCamera(ph.lat, ph.lng, Math.min(1.45, enc.cameraDist), true);
    } else if (playerAction.mode === "sail") {
      const kf = computeKingdomCameraFrame(
        world.slices,
        journeyTick,
        kingdomId
      );
      frameCamera(
        ph.lat,
        ph.lng,
        kf ? Math.min(2.35, kf.cameraDist) : 1.65,
        true
      );
    } else {
      frameCamera(ph.lat, ph.lng, 1.2, true);
    }
  }, [world, room, playerAction, journeyTick, kingdomId, frameCamera]);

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
      city: HistoricalCity,
      atTick: number,
      kId: string,
      atMedium: TravelMedium,
      atPawn: PawnVisualState
    ) => {
      if (!world) return;
      const ph = physicsRef.current;
      const lastChr = ph.chronicle[ph.chronicle.length - 1];
      if (
        lastChr &&
        lastChr.kind === "arrival" &&
        lastChr.cityId === city.id &&
        lastChr.tick === atTick
      ) {
        return;
      }
      const kName = getKingdomDisplayName(
        kId,
        atTick,
        world.meta.kingdoms[kId]?.name
      );
      const text = `${city.name}, ${kName}`;
      ph.summarySteps.push(text);
      ph.chronicle.push({
        kind: "arrival",
        text,
        tick: atTick,
        lat: city.lat,
        lng: city.lng,
        medium: atMedium,
        pawnState: atPawn,
        kingdomId: kId,
        cityId: city.id,
      });
    },
    [world]
  );

  const handleEnterWanderMode = useCallback(() => {
    if (!world || !room || room.status !== "playing" || lockedIn) return;
    const ph = physicsRef.current;
    const city =
      ph.currentCityId !== null ? world.meta.cities[ph.currentCityId] : null;
    const wasSea = medium === "sea";

    if (wasSea && !city) {
      showToast("Sail within a port city's harbor zone before wandering overland.");
      return;
    }

    pushUndoSnapshot();
    setScoutTick(null);
    setSelection({ kind: "player" });

    const finalizeWander = (rawLat: number, rawLng: number) => {
      const validPt = findNearestAuthorizedLandPoint(
        rawLat,
        rawLng,
        kingdomId,
        journeyTick,
        world.slices
      );
      const targetLat = validPt ? validPt.lat : rawLat;
      const targetLng = validPt ? validPt.lng : rawLng;

      // Record city arrival ONLY when switching operation mode (sea -> wander) at `city`
      if (wasSea && city) {
        recordCityArrivalEvent(city, journeyTick, kingdomId, "land", "stagecoach");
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
      setPlayerAction({ mode: "wander", moving: false });
      syncPhysicsToReact();

      const enc = computeCurrentEnclave(
        world.slices,
        journeyTick,
        kingdomId,
        targetLat,
        targetLng
      );
      frameCamera(enc.centerLat, enc.centerLng, enc.cameraDist, true);
    };

    // If currently in the sea inside `city`'s radius, glide smoothly onto authorized land at `city` (accounting distance & trail)!
    if (
      medium === "sea" &&
      city &&
      haversineKm(ph.lat, ph.lng, city.lat, city.lng) > 1.5
    ) {
      const landTarget =
        findNearestAuthorizedLandPoint(
          city.lat,
          city.lng,
          kingdomId,
          journeyTick,
          world.slices
        ) || { lat: city.lat, lng: city.lng };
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
        tick: journeyTick,
        kingdomId,
        finalCityId: city.id,
        onComplete: () => {
          finalizeWander(landTarget.lat, landTarget.lng);
        },
      };
      return;
    }

    // If already on valid land, stay put instead of snapping onto a coastal city pin that may lie offshore
    if (
      medium === "land" &&
      isPointInAuthorizedKingdom(
        ph.lng,
        ph.lat,
        kingdomId,
        journeyTick,
        world.slices
      )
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
    journeyTick,
    kingdomId,
    pushUndoSnapshot,
    recordCityArrivalEvent,
    syncPhysicsToReact,
    frameCamera,
    showToast,
  ]);

  const handleEnterSailMode = useCallback(() => {
    const ph = physicsRef.current;
    if (!world || !room || room.status !== "playing" || lockedIn) return;
    const city =
      ph.currentCityId !== null ? world.meta.cities[ph.currentCityId] : null;
    const wasLand = medium === "land";
    if (wasLand && (!city || !city.isPort)) {
      showToast("You must be at a portuar city to set sail.");
      return;
    }

    pushUndoSnapshot();
    setScoutTick(null);
    setSelection({ kind: "player" });

    const finalizeSail = (waterLat: number, waterLng: number) => {
      // Record city arrival ONLY when switching operation mode (land -> sail) at `city`
      if (wasLand && city) {
        recordCityArrivalEvent(city, journeyTick, kingdomId, "sea", "boat");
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
      setPlayerAction({ mode: "sail", moving: false });
      syncPhysicsToReact();

      const kf = computeKingdomCameraFrame(world.slices, journeyTick, kingdomId);
      if (kf) {
        frameCamera(kf.centerLat, kf.centerLng, kf.cameraDist, true);
      } else {
        frameCamera(waterLat, waterLng, 1.65, true);
      }
    };

    // If currently on land inside a port city's radius, glide the stagecoach smoothly to the port harbor (accounting distance & trail) BEFORE turning into a boat!
    if (medium === "land" && city) {
      const harbor = findNearestHarborWater(city, journeyTick, world);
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
          tick: journeyTick,
          kingdomId,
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
    journeyTick,
    kingdomId,
    pushUndoSnapshot,
    recordCityArrivalEvent,
    syncPhysicsToReact,
    frameCamera,
    showToast,
  ]);

  const handleEnterSettleMode = useCallback(() => {
    const ph = physicsRef.current;
    if (!world || !room || room.status !== "playing" || lockedIn) return;
    const city =
      ph.currentCityId !== null ? world.meta.cities[ph.currentCityId] : null;
    if (!city && medium === "sea") {
      showToast("Make landfall at a city to settle.");
      return;
    }

    setScoutTick(null);
    setSelection({ kind: "player" });

    const finalizeSettlePreview = (targetLat: number, targetLng: number) => {
      ph.lat = targetLat;
      ph.lng = targetLng;
      livePawnRef.current.lat = targetLat;
      livePawnRef.current.lng = targetLng;
      livePawnRef.current.pawnState = "house";
      livePawnRef.current.speedRatio = 0;

      setMedium("land");
      setPawnState("house");
      setIsSettledInCity(Boolean(city));
      setPlayerAction({
        mode: "settle",
        targetTick: Math.min(TOTAL_TICKS - 1, journeyTick + 1),
      });
      syncPhysicsToReact();
      frameCamera(targetLat, targetLng, 1.28, true);
    };

    // Smoothly interpolate boat or coach all the way to `city` before entering Settle mode,
    // accounting for distance, score, and interpolated trail waypoints (never teleporting)!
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
        tick: journeyTick,
        kingdomId,
        finalCityId: city.id,
        onComplete: () => {
          finalizeSettlePreview(city.lat, city.lng);
        },
      };
      return;
    }

    finalizeSettlePreview(city ? city.lat : ph.lat, city ? city.lng : ph.lng);
  }, [
    world,
    room,
    lockedIn,
    medium,
    journeyTick,
    kingdomId,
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
      playerAction.mode !== "settle"
    ) {
      return;
    }

    const nextTick = Math.max(
      journeyTick,
      Math.min(TOTAL_TICKS - 1, playerAction.targetTick)
    );
    if (nextTick === journeyTick) {
      setPlayerAction({ mode: "menu" });
      return;
    }

    pushUndoSnapshot();

    const addSeasons = nextTick - journeyTick;
    const addYears = addSeasons * 0.25;
    const addPts = addYears * 1000;

    let newK = kingdomId;
    const city =
      ph.currentCityId !== null ? world.meta.cities[ph.currentCityId] : null;
    if (city) {
      newK = cityStateAtTick(city, nextTick).k;
      ph.lat = city.lat;
      ph.lng = city.lng;
    } else {
      for (const s of world.slices) {
        if (
          nextTick >= s.startTick &&
          nextTick <= s.endTick &&
          pointInSlice(ph.lng, ph.lat, s)
        ) {
          newK = s.kingdomId;
          break;
        }
      }
    }

    const oldName = getKingdomDisplayName(
      kingdomId,
      journeyTick,
      world.meta.kingdoms[kingdomId]?.name
    );
    const newName = getKingdomDisplayName(
      newK,
      nextTick,
      world.meta.kingdoms[newK]?.name
    );
    const placeLabel = city ? city.name : "homestead";

    ph.totalPoints += addPts;
    const nextYears = yearsElapsed + addYears;

    // Record city arrival before the settlement-end / country-switch event when settling in a city
    if (city) {
      recordCityArrivalEvent(city, journeyTick, kingdomId, "land", "stagecoach");
    }

    const endDate = tickToDateInfo(nextTick);
    const settleEndText = `${endDate.seasonName} ${endDate.year}`;
    const countryChanged = oldName !== newName;
    const mergedText = countryChanged
      ? `${settleEndText}: ${oldName} → ${newName}`
      : settleEndText;

    ph.trail.push({
      lat: ph.lat,
      lng: ph.lng,
      tick: nextTick,
      medium: "land",
      pawnState: "house",
      kingdomId: newK,
      cityId: city?.id,
      event: mergedText,
    });
    ph.summarySteps.push(mergedText);
    ph.chronicle.push({
      kind: countryChanged ? "country_switch" : "settlement_end",
      text: mergedText,
      tick: nextTick,
      lat: ph.lat,
      lng: ph.lng,
      medium: "land",
      pawnState: "house",
      kingdomId: newK,
      cityId: city?.id,
    });

    setScoutTick(null);
    setJourneyTick(nextTick);
    setKingdomId(newK);
    setYearsElapsed(nextYears);
    setIsSettledInCity(Boolean(city));
    setPawnState("house");
    livePawnRef.current.pawnState = "house";
    syncPhysicsToReact();
    setPlayerAction({ mode: "menu" });

    if (countryChanged) {
      showToast(`Borders redrawn! ${placeLabel} is now under ${newName}.`);
    }
  }, [
    world,
    room,
    lockedIn,
    playerAction,
    journeyTick,
    kingdomId,
    yearsElapsed,
    pushUndoSnapshot,
    recordCityArrivalEvent,
    syncPhysicsToReact,
    showToast,
  ]);

  const handleCancelSettle = useCallback(() => {
    setPlayerAction({ mode: "menu" });
  }, []);

  const handleCityArrival = useCallback(
    (
      city: HistoricalCity,
      _arrTick: number,
      newLandKm: number,
      newSeaKm: number,
      newPts: number,
      nextTrail: CompactPathPoint[],
      nextSteps: string[],
      nextChronicle: ChronicleEntry[]
    ) => {
      if (!room || !world || !currentRoundSpec) return;

      setSelection({ kind: "player" });
      setPlayerAction({ mode: "menu" });
      frameCamera(city.lat, city.lng, 1.2, true);

      if (city.id === currentRoundSpec.destCityId) {
        setReachedDest(true);
        const roundedPts = Math.round(newPts);
        if (bestReachedPts === null || roundedPts < bestReachedPts) {
          setBestReachedPts(roundedPts);
        }
        const autoLock = room.mode !== "efficient";
        if (autoLock) setLockedIn(true);
        showToast(
          `Destination ${city.name} reached! Score: ${roundedPts.toLocaleString()} pts`
        );
        submitProgressToServer({
          reachedDestination: true,
          lockedIn: autoLock,
          yearsElapsed: Number(yearsElapsed.toFixed(2)),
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
      yearsElapsed,
      frameCamera,
      showToast,
      submitProgressToServer,
    ]
  );

  const rulesRef = useRef({
    world,
    room,
    destCityId: currentRoundSpec?.destCityId ?? null,
    journeyTick,
    scoutTick,
    medium,
    pawnState,
    kingdomId,
    lockedIn,
    selection,
    playerAction,
  });
  rulesRef.current = {
    world,
    room,
    destCityId: currentRoundSpec?.destCityId ?? null,
    journeyTick,
    scoutTick,
    medium,
    pawnState,
    kingdomId,
    lockedIn,
    selection,
    playerAction,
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
            ? isPointOnPhysicalLand(curLng, curLat, qt.tick, rl.world.lands)
            : qt.medium === "land";
        const effMed: TravelMedium =
          qt.medium === "sea" && !onLandNow ? "sea" : "land";
        const effPawn: PawnVisualState =
          effMed === "sea" ? "boat" : "stagecoach";

        // Account for actual docking distance & score honestly!
        if (stepDistKm > 0.01 && rl.world && rl.room) {
          if (effMed === "sea") {
            const seaInfo = seaPointsPerKm(rl.room.mode, curLat, curLng, brg);
            ph.seaKm += stepDistKm;
            ph.totalPoints += stepDistKm * seaInfo.ptsPerKm;
          } else {
            const mult = landPointsPerKm(
              rl.room.mode,
              curLat,
              curLng,
              rl.world.nav.terrainGrid
            );
            ph.landKm += stepDistKm;
            ph.totalPoints += stepDistKm * mult;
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
            tick: qt.tick,
            medium: effMed,
            pawnState: effPawn,
            kingdomId: qt.kingdomId,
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
        rl.playerAction.mode === "settle"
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

      if (rl.scoutTick !== null) setScoutTick(null);
      setFollowPawn(true);

      if (rl.selection.kind !== "player") {
        setSelection({ kind: "player" });
      }
      if (rl.playerAction.mode === "menu") {
        setPlayerAction({
          mode: rl.medium === "sea" ? "sail" : "wander",
          moving: true,
        });
      } else if (!rl.playerAction.moving) {
        setPlayerAction({ ...rl.playerAction, moving: true });
      }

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

      const cities = rl.world.meta.cities;
      const slices = rl.world.slices;
      const lands = rl.world.lands;

      // STRICT AUTHORIZED REGION CHECK (Zero border-bleed around cities!)
      const isNavigable = (candLat: number, candLng: number): boolean => {
        if (rl.medium === "land") {
          for (let i = 0; i < slices.length; i++) {
            const s = slices[i];
            if (
              s.kingdomId === rl.kingdomId &&
              rl.journeyTick >= s.startTick &&
              rl.journeyTick <= s.endTick &&
              pointInSlice(candLng, candLat, s)
            ) {
              return true;
            }
          }
          return false;
        } else {
          return !isPointOnPhysicalLand(
            candLng,
            candLat,
            rl.journeyTick,
            lands
          );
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

      // Coastal/border recovery: if the pawn currently sits slightly outside its simplified
      // territory polygon (e.g. a coastal city pin like Chalkida, or after a border shift),
      // steer smoothly back onto the nearest valid territory point instead of blocking!
      if (!movedPos && rl.medium === "land" && !isNavigable(ph.lat, ph.lng)) {
        const nearestValid = findNearestAuthorizedLandPoint(
          ph.lat,
          ph.lng,
          rl.kingdomId,
          rl.journeyTick,
          slices,
          desiredBearing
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
          rl.world.nav.terrainGrid
        );
        ph.landKm += actualStepKm;
        ph.totalPoints += actualStepKm * mult;
      } else {
        const seaInfo = seaPointsPerKm(
          rl.room.mode,
          movedPos.lat,
          movedPos.lng,
          usedBearing
        );
        ph.seaKm += actualStepKm;
        ph.totalPoints += actualStepKm * seaInfo.ptsPerKm;
        if (now - lastHudSyncAt > 150) {
          setSeaCurrentInfo({
            ptsPerKm: seaInfo.ptsPerKm,
            currentName: seaInfo.currentName,
          });
        }
      }

      // 100 km City Detection Radius (strictly within the authorized country or sea!)
      const CITY_DETECTION_KM = 100;
      let hitCity: HistoricalCity | null = null;
      let bestDist = CITY_DETECTION_KM;

      for (let i = 0; i < cities.length; i++) {
        const c = cities[i];
        if (rl.medium === "sea" && !c.isPort) continue;
        if (cityStateAtTick(c, rl.journeyTick).k !== rl.kingdomId) continue;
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
          tick: rl.journeyTick,
          medium: rl.medium,
          pawnState: activePawn,
          kingdomId: rl.kingdomId,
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

        // Only record an arrival event automatically when reaching the final destination;
        // intermediate cities are ONLY recorded if the player switches mode (wander/sail/settle) there!
        if (isDestHit) {
          recordCityArrivalEvent(
            hitCity,
            rl.journeyTick,
            rl.kingdomId,
            rl.medium,
            activePawn
          );
        }

        syncPhysicsToReact();
        lastHudSyncAt = now;

        handleCityArrival(
          hitCity,
          rl.journeyTick,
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

  // Visibility modes
  const countryVisibilityMode = useMemo<CountryVisibilityMode>(() => {
    if (!room || room.status !== "playing") return "all_highlighted";
    if (selection.kind === "country") return "single_country_selected";
    if (isPlayerEffectivelySelected) {
      if (playerAction.mode === "wander") return "enclave_only";
      if (playerAction.mode === "sail") return "single_country_only";
      if (playerAction.mode === "settle") return "all_highlighted";
    }
    return "all_highlighted";
  }, [room, selection, isPlayerEffectivelySelected, playerAction.mode]);

  const highlightedCityIds = useMemo<Set<number>>(() => {
    const set = new Set<number>();
    if (!world) return set;

    if (selection.kind === "country") {
      for (const c of world.meta.cities) {
        if (cityStateAtTick(c, displayedTick).k === selection.kingdomId) {
          set.add(c.id);
        }
      }
      return set;
    }

    if (!room || room.status !== "playing") return set;

    if (playerAction.mode !== "settle" && currentCityId !== null) {
      set.add(currentCityId);
    }

    if (isPlayerEffectivelySelected) {
      if (playerAction.mode === "settle") {
        return set;
      }
      if (playerAction.mode === "wander") {
        const curCity =
          currentCityId !== null ? world.meta.cities[currentCityId] : null;
        let targetCompId = curCity
          ? cityStateAtTick(curCity, journeyTick).p
          : -1;
        if (targetCompId === -1 && currentEnclave) {
          for (const c of world.meta.cities) {
            const st = cityStateAtTick(c, journeyTick);
            if (st.k !== kingdomId) continue;
            for (const s of world.slices) {
              if (
                s.kingdomId === kingdomId &&
                journeyTick >= s.startTick &&
                journeyTick <= s.endTick
              ) {
                for (let pIdx = 0; pIdx < s.rings.length; pIdx++) {
                  if (
                    currentEnclave.allowedSlicePolys.has(`${s.id}:${pIdx}`) &&
                    pointInRing(c.lng, c.lat, s.rings[pIdx][0])
                  ) {
                    targetCompId = st.p;
                    break;
                  }
                }
              }
              if (targetCompId !== -1) break;
            }
            if (targetCompId !== -1) break;
          }
        }
        for (const c of world.meta.cities) {
          const st = cityStateAtTick(c, journeyTick);
          if (
            st.k === kingdomId &&
            (targetCompId === -1 || st.p === targetCompId)
          ) {
            set.add(c.id);
          }
        }
        if (currentCityId !== null) set.add(currentCityId);
        return set;
      }
      if (playerAction.mode === "sail") {
        for (const c of world.meta.cities) {
          if (c.isPort && cityStateAtTick(c, journeyTick).k === kingdomId) {
            set.add(c.id);
          }
        }
        return set;
      }
      if (currentCityId !== null) set.add(currentCityId);
    }

    return set;
  }, [
    world,
    room,
    selection,
    displayedTick,
    isPlayerEffectivelySelected,
    playerAction.mode,
    currentCityId,
    journeyTick,
    kingdomId,
    currentEnclave,
  ]);

  const selectedCityId = selection.kind === "city" ? selection.cityId : null;
  const selectedKingdomId =
    selection.kind === "country" ? selection.kingdomId : null;

  const selectedCityHasSmoke = Boolean(
    room?.status === "playing" &&
      selectedCityId !== null &&
      isSettledInCity &&
      currentCityId === selectedCityId
  );

  const handleSelectCity = useCallback(
    (city: HistoricalCity) => {
      setSelection({ kind: "city", cityId: city.id });
      frameCamera(city.lat, city.lng, 1.15, false);
    },
    [frameCamera]
  );

  const handleSelectCountry = useCallback(
    (kId: string) => {
      if (!world) return;
      setSelection({ kind: "country", kingdomId: kId });
      const kf = computeKingdomCameraFrame(world.slices, displayedTick, kId);
      if (kf) {
        frameCamera(kf.centerLat, kf.centerLng, kf.cameraDist, false);
      }
    },
    [world, displayedTick, frameCamera]
  );

  const handleInspectChronicleEntry = useCallback(
    (entry: ChronicleEntry, idx: number) => {
      setActiveChronicleIdx(idx);
      if (room?.status === "playing") {
        setScoutTick(entry.tick === journeyTick ? null : entry.tick);
        if (entry.cityId !== undefined) {
          setSelection({ kind: "city", cityId: entry.cityId });
        } else {
          setSelection({ kind: "none" });
        }
        frameCamera(entry.lat, entry.lng, 1.22, false);
      } else if (room?.status === "reveal") {
        setIsCinematicPlaying(false);
        setJourneyTick(entry.tick);
        setKingdomId(entry.kingdomId);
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
    [room?.status, journeyTick, frameCamera]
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
      setRoom(data.room);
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
  };

  const handleRematch = async () => {
    if (!room) return;
    initializedRoundKeyRef.current = "";
    revealTriggeredKeyRef.current = "";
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
  };

  const revealPaths = useMemo<RenderedPathLine[]>(() => {
    if (!room || room.status !== "reveal" || !currentRoundSpec) return [];
    if (isCinematicPlaying) {
      return [
        {
          id: replayingPathId || "best",
          label: replayingPathLabel,
          color: replayingPathColor,
          isBest: replayingPathId === "best",
          points: cinematicTrail,
        },
      ];
    }
    const lines: RenderedPathLine[] = [
      {
        id: "best",
        label: "Optimal Historical Route",
        color: "#b8860b",
        isBest: true,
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
        isSelf,
        points: sub.path,
      });
    }
    return lines;
  }, [
    room,
    currentRoundSpec,
    isCinematicPlaying,
    replayingPathId,
    replayingPathLabel,
    replayingPathColor,
    cinematicTrail,
    playerId,
  ]);

  if (loadError) {
    return (
      <div
        id="load-error-screen"
        className="w-screen h-screen flex items-center justify-center p-6 text-center"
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

  if (!world) {
    return (
      <div
        id="loading-screen"
        className="w-screen h-screen flex flex-col items-center justify-center"
      >
        <div id="loading-card" className="atlas-paper px-8 py-6 text-center">
          <div className="w-8 h-8 border-2 border-[#8b261d] border-t-transparent animate-spin mx-auto mb-3" />
          <h2 className="font-serif-atlas text-2xl font-bold tracking-widest text-[#23170e]">
            PEREGRINU
          </h2>
          <p className="text-xs italic text-[#574430] mt-1">
            Charting coastlines, canals, and historical borders...
          </p>
        </div>
      </div>
    );
  }

  const startCity = currentRoundSpec
    ? world.meta.cities[currentRoundSpec.startCityId]
    : null;
  const destCity = currentRoundSpec
    ? world.meta.cities[currentRoundSpec.destCityId]
    : null;
  const destKingdomId = destCity
    ? cityStateAtTick(destCity, displayedTick).k
    : null;
  const destKingdom = destKingdomId
    ? world.meta.kingdoms[destKingdomId]
    : undefined;
  const playerKingdom = world.meta.kingdoms[kingdomId];
  const currentCity =
    currentCityId !== null ? world.meta.cities[currentCityId] : null;
  const selectedCityObj =
    selectedCityId !== null ? world.meta.cities[selectedCityId] : null;
  const selectedCountryObj =
    selectedKingdomId !== null ? world.meta.kingdoms[selectedKingdomId] : null;

  const showStartPin = Boolean(
    room &&
      room.status !== "lobby" &&
      startCity &&
      currentCityId !== startCity.id &&
      haversineKm(hudLat, hudLng, startCity.lat, startCity.lng) > 100
  );

  // Radial capabilities
  const canWanderFromHere = Boolean(medium === "land" || currentCity !== null);
  const canSailFromHere = Boolean(
    medium === "sea" || (currentCity && currentCity.isPort)
  );
  const canSettleHere = Boolean(medium === "land" || currentCity !== null);

  let radialMenuNode: React.ReactNode = null;
  if (
    room &&
    room.status === "playing" &&
    !lockedIn &&
    isPlayerEffectivelySelected &&
    scoutTick === null
  ) {
    if (playerAction.mode === "settle") {
      const targetInfo = tickToDateInfo(playerAction.targetTick);
      radialMenuNode = (
        <div
          id="settle-preview-menu"
          className="relative -translate-x-1/2 -translate-y-full -mt-7 atlas-paper px-3 py-2 text-center min-w-[215px]"
        >
          <div className="text-[10px] uppercase tracking-widest text-[#7a644b] font-bold">
            Settle Until
          </div>
          <div
            id="settle-target-date-label"
            className="font-serif-atlas text-base font-bold text-[#23170e] mb-1.5"
          >
            {targetInfo.seasonName} {targetInfo.year}
          </div>
          <div
            id="settle-step-controls"
            className="flex items-center justify-center gap-1 mb-2"
          >
            <button
              id="settle-minus-year-button"
              type="button"
              disabled={playerAction.targetTick <= journeyTick}
              onClick={() =>
                setPlayerAction({
                  mode: "settle",
                  targetTick: Math.max(
                    journeyTick,
                    playerAction.targetTick - 4
                  ),
                })
              }
              className="atlas-btn px-1.5 py-0.5 text-[10px] font-mono font-bold cursor-pointer"
              title="-1 Year"
            >
              -1y
            </button>
            <button
              id="settle-minus-season-button"
              type="button"
              disabled={playerAction.targetTick <= journeyTick}
              onClick={() =>
                setPlayerAction({
                  mode: "settle",
                  targetTick: Math.max(
                    journeyTick,
                    playerAction.targetTick - 1
                  ),
                })
              }
              className="atlas-btn px-2.5 py-0.5 text-sm font-bold cursor-pointer"
              title="-1 Season"
            >
              -
            </button>
            <button
              id="settle-plus-season-button"
              type="button"
              disabled={playerAction.targetTick >= TOTAL_TICKS - 1}
              onClick={() =>
                setPlayerAction({
                  mode: "settle",
                  targetTick: Math.min(
                    TOTAL_TICKS - 1,
                    playerAction.targetTick + 1
                  ),
                })
              }
              className="atlas-btn px-2.5 py-0.5 text-sm font-bold cursor-pointer"
              title="+1 Season"
            >
              +
            </button>
            <button
              id="settle-plus-year-button"
              type="button"
              disabled={playerAction.targetTick >= TOTAL_TICKS - 1}
              onClick={() =>
                setPlayerAction({
                  mode: "settle",
                  targetTick: Math.min(
                    TOTAL_TICKS - 1,
                    playerAction.targetTick + 4
                  ),
                })
              }
              className="atlas-btn px-1.5 py-0.5 text-[10px] font-mono font-bold cursor-pointer"
              title="+1 Year"
            >
              +1y
            </button>
          </div>
          <div id="settle-confirm-actions" className="grid grid-cols-2 gap-1.5">
            <button
              id="settle-cancel-button"
              type="button"
              onClick={handleCancelSettle}
              className="atlas-btn py-1 px-2 text-[11px] font-bold uppercase cursor-pointer"
            >
              Cancel
            </button>
            <button
              id="settle-confirm-button"
              type="button"
              onClick={handleConfirmSettle}
              className="atlas-btn-primary py-1 px-2 text-[11px] font-bold uppercase flex items-center justify-center gap-1 cursor-pointer"
            >
              <Check className="w-3 h-3" />
              <span>Confirm</span>
            </button>
          </div>
        </div>
      );
    } else {
      const buttonsVisible =
        currentCityId !== null ||
        playerAction.mode === "menu" ||
        !playerAction.moving;
      if (buttonsVisible) {
        radialMenuNode = (
          <div id="radial-action-menu" className="relative pointer-events-none">
            <button
              id="wander-hud-button"
              type="button"
              disabled={!canWanderFromHere}
              onClick={handleEnterWanderMode}
              className={`pointer-events-auto absolute -left-24 -top-12 px-2.5 py-1 text-xs font-serif-atlas font-bold uppercase tracking-wider flex items-center gap-1 cursor-pointer shadow-md ${
                playerAction.mode === "wander"
                  ? "atlas-btn-primary"
                  : "atlas-btn"
              }`}
              title={
                canWanderFromHere
                  ? "Wander overland across this enclave"
                  : "Dock within a port city's harbor zone to wander overland"
              }
            >
              <Compass className="w-3.5 h-3.5" />
              <span>Wander</span>
            </button>

            <button
              id="sail-hud-button"
              type="button"
              disabled={!canSailFromHere}
              onClick={handleEnterSailMode}
              className={`pointer-events-auto absolute -translate-x-1/2 -top-20 px-2.5 py-1 text-xs font-serif-atlas font-bold uppercase tracking-wider flex items-center gap-1 cursor-pointer shadow-md ${
                playerAction.mode === "sail"
                  ? "atlas-btn-maritime"
                  : "atlas-btn"
              }`}
              title={
                canSailFromHere
                  ? "Sail across the seas to reachable ports of this realm"
                  : "Reach a portuar city with sea access to sail"
              }
            >
              <Ship className="w-3.5 h-3.5" />
              <span>Sail</span>
            </button>

            <button
              id="settle-hud-button"
              type="button"
              disabled={!canSettleHere}
              onClick={handleEnterSettleMode}
              className="pointer-events-auto absolute left-4 -top-12 atlas-btn px-2.5 py-1 text-xs font-serif-atlas font-bold uppercase tracking-wider flex items-center gap-1 cursor-pointer shadow-md"
              title="Settle on land and let historical years pass"
            >
              <Home className="w-3.5 h-3.5 text-[#8b261d]" />
              <span>Settle</span>
            </button>
          </div>
        );
      }
    }
  }

  const radialAnchor = currentCity
    ? { lat: currentCity.lat, lng: currentCity.lng }
    : { lat: hudLat, lng: hudLng };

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
    world.nav.terrainGrid
  );

  const mm = String(Math.floor(remainingSec / 60)).padStart(2, "0");
  const ss = String(remainingSec % 60).padStart(2, "0");

  return (
    <main
      id="peregrinu-game-root"
      className="relative w-screen h-screen overflow-hidden select-none"
    >
      <Globe3D
        meta={world.meta}
        slices={world.slices}
        lands={world.lands}
        foamPolys={world.foamPolys}
        rippleLines={world.rippleLines}
        terrainGrid={world.nav.terrainGrid}
        currentTick={displayedTick}
        mode={room?.mode || selectedMode}
        livePawnRef={livePawnRef}
        countryVisibilityMode={countryVisibilityMode}
        selectedKingdomId={selectedKingdomId}
        playerKingdomId={!room || room.status === "lobby" ? "" : kingdomId}
        allowedEnclaveSlicePolys={
          countryVisibilityMode === "enclave_only" && currentEnclave
            ? currentEnclave.allowedSlicePolys
            : null
        }
        highlightedCityIds={highlightedCityIds}
        selectedCityId={selectedCityId}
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
              isCinematicPlaying ||
              (room.status === "reveal" && activeChronicleIdx !== null))
        )}
        isPlayerSelected={isPlayerEffectivelySelected}
        radialMenuContent={radialMenuNode}
        radialAnchorLatLng={radialAnchor}
        liveTrail={room?.status === "playing" ? trail : []}
        revealPaths={revealPaths}
        isReplayPlaying={isCinematicPlaying}
        replayRunSeq={replayRunSeq}
        floatingEvents={floatingEvents}
        selectedPathId={
          room?.status === "reveal" && !isCinematicPlaying
            ? selectedPathId
            : null
        }
        followPawn={
          room?.status === "playing" || isCinematicPlaying ? followPawn : false
        }
        onFollowChange={setFollowPawn}
        cameraFrameSignal={cameraFrameSignal}
        zoomSignal={zoomSignal}
        onClickPlayer={handleSelectPlayerAndRestore}
        onClickCity={handleSelectCity}
        onClickCountry={handleSelectCountry}
        onClickEmpty={() => setSelection({ kind: "none" })}
        onSelectPath={(pid) => {
          setSelectedPathId(pid);
          setActiveChronicleIdx(null);
          const found = revealPaths.find((r) => r.id === pid);
          if (found && found.points.length > 0) {
            const lastP = found.points[found.points.length - 1];
            setJourneyTick(lastP.tick);
            setScoutTick(null);
          }
        }}
      />

      {/* Top Gameplay HUD Bar */}
      {room && room.status === "playing" && startCity && destCity && (
        <div
          id="top-hud-bar"
          className="pointer-events-none fixed top-3 inset-x-4 z-20 flex flex-wrap items-start justify-between gap-2"
        >
          <div
            id="mission-hud-card"
            className="pointer-events-auto flex flex-wrap items-center gap-3 atlas-paper px-3.5 py-2"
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
                  {startCity.name}
                </button>
                <span className="text-[#7a644b]">→</span>
                <button
                  id="mission-dest-city-button"
                  type="button"
                  onClick={() => handleSelectCity(destCity)}
                  className="font-serif-atlas font-bold text-[#8b261d] text-base hover:underline cursor-pointer"
                >
                  {destCity.name}
                </button>
                {destKingdom && (
                  <button
                    id="mission-dest-realm-button"
                    type="button"
                    onClick={() => handleSelectCountry(destKingdom.id)}
                    className="inline-flex items-center gap-1.5 text-xs bg-[#e6d6b0] border border-[#856b49] px-2 py-0.5 text-[#23170e] hover:border-[#23170e] cursor-pointer"
                  >
                    <span
                      className="w-2 h-2 border border-[#23170e]"
                      style={{ backgroundColor: getCountryColor(destKingdom.id, destKingdom.color) }}
                    />
                    <span className="font-semibold">
                      {getKingdomDisplayName(
                        destKingdom.id,
                        displayedTick,
                        destKingdom.name
                      )}
                    </span>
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

            <button
              id="current-realm-hud-button"
              type="button"
              onClick={() => handleSelectCountry(kingdomId)}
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
                    backgroundColor: getCountryColor(kingdomId, playerKingdom?.color || "#8c7a5b"),
                  }}
                />
                <span className="truncate max-w-[140px]">
                  {getKingdomDisplayName(
                    kingdomId,
                    displayedTick,
                    playerKingdom?.name
                  )}
                </span>
              </div>
            </button>

            <div className="h-6 w-px bg-[#856b49]/50" />

            <button
              id="focus-traveler-top-hud-button"
              type="button"
              onClick={handleSelectPlayerAndRestore}
              className={`px-2.5 py-1 text-xs font-bold border cursor-pointer ${
                isPlayerEffectivelySelected
                  ? "bg-[#8b261d] text-[#f9f3e5] border-[#4a110c]"
                  : "atlas-btn"
              }`}
              title="Select traveler and restore current action"
            >
              {currentCity ? `In ${currentCity.name}` : "Traveler"}
            </button>
          </div>

          <div
            id="journey-stats-hud-card"
            className="pointer-events-auto flex flex-wrap items-center gap-2 atlas-paper px-3 py-2"
          >
            <div
              id="journey-metrics-strip"
              className="flex items-center gap-2.5 text-xs font-mono mr-1"
            >
              <span
                id="journey-years-stat"
                className="flex items-center gap-1 text-[#23170e]"
              >
                <Hourglass className="w-3.5 h-3.5 text-[#8b261d]" />
                {yearsElapsed.toFixed(2)}y
              </span>
              <span
                id="journey-land-stat"
                className="flex items-center gap-1 text-[#23170e]"
              >
                <Compass className="w-3.5 h-3.5 text-[#2e5938]" />
                {Math.round(landKm).toLocaleString()}km
              </span>
              <span
                id="journey-sea-stat"
                className="flex items-center gap-1 text-[#23170e]"
              >
                <Ship className="w-3.5 h-3.5 text-[#1f4b66]" />
                {Math.round(seaKm).toLocaleString()}km
              </span>
              <span
                id="journey-score-badge"
                className="text-sm font-extrabold text-[#8b261d] bg-[#e6d6b0] border border-[#6e5638] px-2 py-0.5"
              >
                {Math.round(totalPoints).toLocaleString()} pts
              </span>
            </div>

            <button
              id="chronicle-hud-button"
              type="button"
              onClick={() => setShowLiveChronicle((v) => !v)}
              className={`px-2.5 py-1 text-xs font-bold flex items-center gap-1 border cursor-pointer ${
                showLiveChronicle
                  ? "bg-[#8b261d] text-[#f9f3e5] border-[#4a110c]"
                  : "atlas-btn"
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Chronicle</span>
            </button>

            {room.mode === "efficient" ? (
              <>
                <button
                  id="undo-hud-button"
                  type="button"
                  disabled={undoStack.length === 0 || lockedIn}
                  onClick={handleUndo}
                  className="atlas-btn px-2.5 py-1 text-xs font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span>Undo</span>
                </button>
                <button
                  id="reset-round-hud-button"
                  type="button"
                  disabled={lockedIn}
                  onClick={handleResetRound}
                  className="atlas-btn p-1.5 cursor-pointer"
                  title="Reset round"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </>
            ) : (
              <span
                id="no-undo-hud-badge"
                className="text-[10px] uppercase tracking-wider font-bold text-[#8b261d] bg-[#8b261d]/10 border border-[#8b261d]/50 px-2 py-1"
              >
                No Undo
              </span>
            )}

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
                className="atlas-btn-primary px-3 py-1 text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>
                  Seal Route (
                  {(bestReachedPts ?? Math.round(totalPoints)).toLocaleString()}{" "}
                  pts)
                </span>
              </button>
            )}

            {/* Option to end & replay even an incomplete journey without waiting out the clock! */}
            {!reachedDest && bestReachedPts === null && !lockedIn && (
              <button
                id="end-and-replay-hud-button"
                type="button"
                onClick={() => {
                  syncPhysicsToReact();
                  setLockedIn(true);
                  submitProgressToServer({
                    reachedDestination: false,
                    lockedIn: true,
                    forceReplace: true,
                  });
                }}
                className="atlas-btn px-2.5 py-1 text-xs font-bold flex items-center gap-1 cursor-pointer"
                title="End expedition now and proceed to route replay & comparison"
              >
                <Flag className="w-3.5 h-3.5 text-[#8b261d]" />
                <span>End & Replay</span>
              </button>
            )}

            {lockedIn && (
              <span
                id="route-sealed-hud-badge"
                className="flex items-center gap-1 bg-[#2e5938]/15 border border-[#2e5938] text-[#2e5938] font-bold px-2.5 py-1 text-xs"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Sealed</span>
              </span>
            )}
          </div>
        </div>
      )}

      {/* Live Interactive Chronicle Drawer */}
      {room && room.status === "playing" && showLiveChronicle && (
        <div
          id="live-chronicle-drawer"
          className="pointer-events-auto fixed top-20 left-5 z-30 w-80 sm:w-92 atlas-paper p-4 max-h-96 flex flex-col"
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
            {normalizeChronicleEntries(chronicle, world.meta).map((entry, idx) => (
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
          className="pointer-events-none fixed bottom-32 left-16 z-20"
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
        className="pointer-events-auto fixed bottom-32 left-5 z-20 flex flex-col gap-1.5"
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
        {room && room.status === "playing" && (
          <button
            id="focus-traveler-hud-button"
            type="button"
            onClick={handleSelectPlayerAndRestore}
            className={`w-9 h-9 border flex items-center justify-center cursor-pointer ${
              isPlayerEffectivelySelected && scoutTick === null
                ? "bg-[#8b261d] text-[#f9f3e5] border-[#4a110c]"
                : "atlas-btn"
            }`}
            title="Select & Focus Traveler"
          >
            <Crosshair className="w-4 h-4" />
          </button>
        )}
        {room && (
          <button
            id="exit-to-menu-hud-button"
            type="button"
            onClick={() => {
              setRoom(null);
              setSelection({ kind: "none" });
              setScoutTick(null);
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

      {/* Selected City Popup */}
      {selectedCityObj && (
        <CityInfoPopup
          city={selectedCityObj}
          meta={world.meta}
          displayedTick={displayedTick}
          onSelectCountry={handleSelectCountry}
          onInspectTick={(targetTick) => {
            if (!room || room.status === "lobby") setPreviewTick(targetTick);
            else if (room.status === "playing")
              setScoutTick(targetTick === journeyTick ? null : targetTick);
            else setJourneyTick(targetTick);
          }}
          onClose={() => setSelection({ kind: "none" })}
        />
      )}

      {/* Selected Country Popup */}
      {selectedCountryObj && (
        <CountryInfoPopup
          kingdom={selectedCountryObj}
          meta={world.meta}
          displayedTick={displayedTick}
          onSelectCity={handleSelectCity}
          onInspectTick={(targetTick) => {
            if (!room || room.status === "lobby") setPreviewTick(targetTick);
            else if (room.status === "playing")
              setScoutTick(targetTick === journeyTick ? null : targetTick);
            else setJourneyTick(targetTick);
          }}
          onClose={() => setSelection({ kind: "none" })}
        />
      )}

      {/* Always-Visible Bottom-Center 180-Heading Compass Helm Joystick */}
      {room && room.status === "playing" && !lockedIn && (
        <MobileJoystick
          disabled={playerAction.mode === "settle"}
          onVectorChange={(v) => {
            helmVecRef.current = v;
          }}
        />
      )}

      {/* Lobby Overlay */}
      {(!room || room.status === "lobby") && (
        <LobbyOverlay
          room={room}
          playerId={playerId}
          playerName={playerName}
          onPlayerNameChange={handlePlayerNameChange}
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
            meta={world.meta}
            playerId={playerId}
            roundSpec={currentRoundSpec}
            isCinematicPlaying={isCinematicPlaying}
            displayedTick={displayedTick}
            currentKingdomId={kingdomId}
            replayingPathId={replayingPathId}
            replayingPathLabel={replayingPathLabel}
            selectedPathId={selectedPathId}
            activeChronicleIndex={activeChronicleIdx}
            onSelectPath={(pid) => {
              setSelectedPathId(pid);
              setActiveChronicleIdx(null);
              const found = revealPaths.find((r) => r.id === pid);
              if (found && found.points.length > 0) {
                const lastP = found.points[found.points.length - 1];
                setJourneyTick(lastP.tick);
                setScoutTick(null);
              }
            }}
            onReplayPath={startPathReplay}
            onClickChronicleEntry={handleInspectChronicleEntry}
            onSkipCinematic={() => {
              setIsCinematicPlaying(false);
              setFollowPawn(false);
              setFloatingEvents([]);
              const pts = replayDataRef.current.pts;
              if (pts.length > 0) {
                setJourneyTick(pts[pts.length - 1].tick);
              }
            }}
            onNextRound={handleNextRound}
            onRematch={handleRematch}
            onExitToMenu={() => {
              setRoom(null);
              setSelection({ kind: "none" });
              setScoutTick(null);
              initializedRoundKeyRef.current = "";
              revealTriggeredKeyRef.current = "";
            }}
          />
        )}

      {/* Bottom Historical Timeline Bar */}
      <div
        id="timeline-bar-container"
        className="pointer-events-none fixed bottom-0 inset-x-0 z-20"
      >
        <TimelineBar
          meta={world.meta}
          displayedTick={displayedTick}
          journeyTick={journeyTick}
          isScoutingTimeline={scoutTick !== null && scoutTick !== journeyTick}
          isPlaying={Boolean(room && room.status === "playing" && !lockedIn)}
          selectedCity={selectedCityObj}
          selectedCountry={selectedCountryObj}
          onScrubTimeline={(newTick) => {
            if (!room || room.status === "lobby") {
              setPreviewTick(newTick);
            } else if (room.status === "playing") {
              setScoutTick(newTick === journeyTick ? null : newTick);
            } else {
              setIsCinematicPlaying(false);
              setJourneyTick(newTick);
            }
          }}
          onReturnToTravelerTick={handleSelectPlayerAndRestore}
        />
      </div>
    </main>
  );
}
