"use client";

import React, { useEffect, useRef } from "react";
import polygonClipping, {
  MultiPolygon as ClipMultiPolygon,
  Pair as ClipPair,
  Polygon as ClipPolygon,
} from "polygon-clipping";
import * as THREE from "three";
import { getCountryColor } from "@/lib/countryColors";
import { getKingdomDisplayName } from "@/lib/countryEras";
import {
  cityStateAtTick,
  haversineKm,
  latLngToVec3,
  pointInSlice,
  stepLatLng,
} from "@/lib/geography";
import {
  BoatRig,
  CityModelRig,
  createHomesteadHouseModel,
  createMapPinMesh,
  createSailingBoatModel,
  createSelectedCityModel,
  createStagecoachModel,
  HouseRig,
  StagecoachRig,
} from "@/lib/models3d";
import { WorldMetaData } from "@/lib/solver";
import {
  buildSphericalLineGeometry,
  buildSphericalPolygonGeometry,
  buildSphericalPolylineGeometry,
} from "@/lib/sphericalMesh";
import {
  CompactPathPoint,
  GameMode,
  HistoricalCity,
  PawnVisualState,
  PhysicalLandPolygon,
  TerritorySlice,
} from "@/lib/types";

export interface RenderedPathLine {
  id: string;
  label: string;
  color: string;
  isBest?: boolean;
  isSelf?: boolean;
  points: CompactPathPoint[];
}

export interface FloatingGlobeEvent {
  id: number;
  text: string;
  lat: number;
  lng: number;
  spawnedAtMs: number;
  durationMs?: number;
}

export interface LivePawnSync {
  lat: number;
  lng: number;
  bearingRad: number;
  pawnState: PawnVisualState;
  speedRatio: number;
  altitudeOut?: number;
  camHeadingRad?: number;
}

export type CountryVisibilityMode =
  | "all_highlighted"
  | "single_country_selected"
  | "single_country_only"
  | "enclave_only";

interface Globe3DProps {
  meta: WorldMetaData;
  slices: TerritorySlice[];
  lands: PhysicalLandPolygon[];
  foamPolys: number[][][][];
  rippleLines: number[][][];
  terrainGrid: number[];
  currentTick: number;
  mode: GameMode;
  livePawnRef: React.MutableRefObject<LivePawnSync>;

  countryVisibilityMode: CountryVisibilityMode;
  selectedKingdomId: string | null;
  playerKingdomId: string;
  allowedEnclaveSlicePolys: Set<string> | null;

  highlightedCityIds: Set<number>;
  selectedCityId: number | null;
  currentCityId: number | null;
  isSettledInCity: boolean;
  selectedCityHasSmoke: boolean;

  startCityId: number | null;
  showStartPin: boolean;
  destCityId: number | null;

  showPawn3D: boolean;
  isPlayerSelected: boolean;
  radialMenuContent?: React.ReactNode;
  radialAnchorLatLng?: { lat: number; lng: number } | null;

  liveTrail: CompactPathPoint[];
  revealPaths: RenderedPathLine[];
  isReplayPlaying?: boolean;
  replayRunSeq?: number;
  floatingEvents?: FloatingGlobeEvent[];
  selectedPathId: string | null;

  followPawn: boolean;
  onFollowChange: (follow: boolean) => void;
  cameraFrameSignal?: {
    seq: number;
    lat: number;
    lng: number;
    dist?: number;
  };
  zoomSignal?: { seq: number; delta: number };

  onClickPlayer?: () => void;
  onClickCity?: (city: HistoricalCity) => void;
  onClickCountry?: (kingdomId: string) => void;
  onClickEmpty?: () => void;
  onSelectPath?: (pathId: string) => void;
}

const MAP_SURFACE_R = 1.0;
const OCEAN_OCCLUDER_R = 0.998;
const MINIATURE_SURFACE_R = 1.00005;

const TRAIL_FADE_DURATION_MS = 10_000;

/**
 * Converts a fixed country hex color into exact normal & highlighted selection hex integers.
 * Preserves the exact fixed hue & saturation from `COUNTRY_COLORS` so no two countries
 * ever wash out into the same shade.
 */
function toAntiqueCountryColors(hex: string): {
  normalHex: number;
  selectedHex: number;
} {
  const clean = hex.replace("#", "");
  const num = parseInt(clean, 16) || 0xb88456;
  const r0 = (num >> 16) & 255;
  const g0 = (num >> 8) & 255;
  const b0 = num & 255;

  // Brighten gently when selected/highlighted while preserving hue identity
  const selR = Math.min(255, Math.round(r0 + (255 - r0) * 0.22));
  const selG = Math.min(255, Math.round(g0 + (255 - g0) * 0.2));
  const selB = Math.min(255, Math.round(b0 + (255 - b0) * 0.15));

  return {
    normalHex: num,
    selectedHex: (selR << 16) | (selG << 8) | selB,
  };
}

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const n = parseInt(clean, 16) || 0x8b261d;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function distToSegmentSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 1e-6) return wx * wx + wy * wy;
  const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / lenSq));
  const dx = px - (ax + t * vx);
  const dy = py - (ay + t * vy);
  return dx * dx + dy * dy;
}

/**
 * Computes the EXACT 2D boolean intersection of a 100 km geodesic disk around `city`
 * with the authorized region:
 *   - On Land (`isBoat === false`): `Disk ∩ CountryPolygons`
 *   - At Sea  (`isBoat === true`):  `Disk \ PhysicalLandPolygons` (i.e. `Disk ∩ Sea`)
 *
 * Ensures the city convenience disk & its perimeter NEVER cross a country border or coastline!
 */
function buildClippedCityDiskGeometry(
  city: HistoricalCity,
  radiusKm: number,
  isBoat: boolean,
  targetKingdomId: string,
  currentTick: number,
  slices: TerritorySlice[],
  lands: PhysicalLandPolygon[],
  sphereRadius: number
): { ringGeo: THREE.BufferGeometry; discGeo: THREE.BufferGeometry } {
  const segs = 64;
  const diskRing: ClipPair[] = [];
  let minLng = 180;
  let maxLng = -180;
  let minLat = 90;
  let maxLat = -90;

  for (let i = 0; i <= segs; i++) {
    const brg = ((i % segs) / segs) * Math.PI * 2;
    const p = stepLatLng(city.lat, city.lng, brg, radiusKm);
    let lng = p.lng;
    if (lng - city.lng > 180) lng -= 360;
    if (lng - city.lng < -180) lng += 360;
    diskRing.push([lng, p.lat]);
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
  }

  let clippedMulti: number[][][][] = [];

  try {
    if (!isBoat) {
      // Intersect disk with active polygons of `targetKingdomId` overlapping disk bbox
      const countryMulti: ClipMultiPolygon = [];
      for (let i = 0; i < slices.length; i++) {
        const s = slices[i];
        if (
          s.kingdomId !== targetKingdomId ||
          currentTick < s.startTick ||
          currentTick > s.endTick
        ) {
          continue;
        }
        if (
          s.bbox[2] < minLng ||
          s.bbox[0] > maxLng ||
          s.bbox[3] < minLat ||
          s.bbox[1] > maxLat
        ) {
          continue;
        }
        for (let pIdx = 0; pIdx < s.rings.length; pIdx++) {
          const pm = s.polyMeta?.[pIdx];
          if (
            pm &&
            (pm.bbox[2] < minLng ||
              pm.bbox[0] > maxLng ||
              pm.bbox[3] < minLat ||
              pm.bbox[1] > maxLat)
          ) {
            continue;
          }
          countryMulti.push(s.rings[pIdx] as unknown as ClipPolygon);
        }
      }
      if (countryMulti.length > 0) {
        clippedMulti = polygonClipping.intersection(
          [diskRing],
          countryMulti
        ) as unknown as number[][][][];
      }
    } else {
      // Boat mode: Intersect disk with Sea = Disk DIFFERENCE Physical Land!
      const localLandMulti: ClipMultiPolygon = [];
      for (let i = 0; i < lands.length; i++) {
        const lp = lands[i];
        if (currentTick < lp.startTick || currentTick > lp.endTick) continue;
        if (
          lp.bbox[2] < minLng ||
          lp.bbox[0] > maxLng ||
          lp.bbox[3] < minLat ||
          lp.bbox[1] > maxLat
        ) {
          continue;
        }
        for (let pIdx = 0; pIdx < lp.rings.length; pIdx++) {
          localLandMulti.push(lp.rings[pIdx] as unknown as ClipPolygon);
        }
      }
      if (localLandMulti.length > 0) {
        clippedMulti = polygonClipping.difference(
          [diskRing],
          localLandMulti
        ) as unknown as number[][][][];
      } else {
        clippedMulti = [[diskRing as unknown as number[][] ]];
      }
    }
  } catch {
    clippedMulti = [[diskRing as unknown as number[][] ]];
  }

  const discGeo = buildSphericalPolygonGeometry(
    clippedMulti,
    sphereRadius,
    0.45
  );
  const ringGeo = buildSphericalLineGeometry(clippedMulti, sphereRadius);
  return { ringGeo, discGeo };
}

interface CachedSlice3D {
  slice: TerritorySlice;
  polyMeshes: THREE.Mesh[];
  polyMats: THREE.MeshStandardMaterial[];
  borderLines: THREE.LineSegments[];
  borderMats: THREE.LineBasicMaterial[];
  normalHex: number;
  selectedHex: number;
}

interface CityRadiusEntry {
  key: string;
  group: THREE.Group;
  ring: THREE.LineSegments;
  ringMat: THREE.LineBasicMaterial;
  disc: THREE.Mesh;
  discMat: THREE.MeshBasicMaterial;
}

interface City3DPoolEntry {
  rig: CityModelRig;
  cityId: number;
}

export default function Globe3D({
  meta,
  slices,
  lands,
  foamPolys,
  rippleLines,
  currentTick,
  mode,
  livePawnRef,
  countryVisibilityMode,
  selectedKingdomId,
  playerKingdomId,
  allowedEnclaveSlicePolys,
  highlightedCityIds,
  selectedCityId,
  currentCityId,
  isSettledInCity,
  selectedCityHasSmoke,
  startCityId,
  showStartPin,
  destCityId,
  showPawn3D,
  isPlayerSelected,
  radialMenuContent,
  radialAnchorLatLng,
  liveTrail,
  revealPaths,
  isReplayPlaying = false,
  replayRunSeq = 0,
  floatingEvents = [],
  selectedPathId,
  followPawn,
  onFollowChange,
  cameraFrameSignal,
  zoomSignal,
  onClickPlayer,
  onClickCity,
  onClickCountry,
  onClickEmpty,
  onSelectPath,
}: Globe3DProps) {
  const webglContainerRef = useRef<HTMLDivElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const radialDivRef = useRef<HTMLDivElement | null>(null);
  const tooltipDivRef = useRef<HTMLDivElement | null>(null);

  const screenCityTargetsRef = useRef<
    { city: HistoricalCity; x: number; y: number }[]
  >([]);
  const screenPawnPosRef = useRef<{
    x: number;
    y: number;
    visible: boolean;
    modelRendered: boolean;
  }>({ x: -999, y: -999, visible: false, modelRendered: false });
  const screenRevealPolylinesRef = useRef<
    { id: string; label: string; pts: [number, number][] }[]
  >([]);

  const propsRef = useRef({
    meta,
    slices,
    lands,
    foamPolys,
    rippleLines,
    currentTick,
    mode,
    countryVisibilityMode,
    selectedKingdomId,
    playerKingdomId,
    allowedEnclaveSlicePolys,
    highlightedCityIds,
    selectedCityId,
    currentCityId,
    isSettledInCity,
    selectedCityHasSmoke,
    startCityId,
    showStartPin,
    destCityId,
    showPawn3D,
    isPlayerSelected,
    radialAnchorLatLng,
    liveTrail,
    revealPaths,
    isReplayPlaying,
    replayRunSeq,
    floatingEvents,
    selectedPathId,
    followPawn,
    onFollowChange,
    onClickPlayer,
    onClickCity,
    onClickCountry,
    onClickEmpty,
    onSelectPath,
  });
  propsRef.current = {
    meta,
    slices,
    lands,
    foamPolys,
    rippleLines,
    currentTick,
    mode,
    countryVisibilityMode,
    selectedKingdomId,
    playerKingdomId,
    allowedEnclaveSlicePolys,
    highlightedCityIds,
    selectedCityId,
    currentCityId,
    isSettledInCity,
    selectedCityHasSmoke,
    startCityId,
    showStartPin,
    destCityId,
    showPawn3D,
    isPlayerSelected,
    radialAnchorLatLng,
    liveTrail,
    revealPaths,
    isReplayPlaying,
    replayRunSeq,
    floatingEvents,
    selectedPathId,
    followPawn,
    onFollowChange,
    onClickPlayer,
    onClickCity,
    onClickCountry,
    onClickEmpty,
    onSelectPath,
  };

  const camSphericalRef = useRef({
    lat: livePawnRef.current.lat || 46,
    lng: livePawnRef.current.lng || 4,
    targetLat: livePawnRef.current.lat || 46,
    targetLng: livePawnRef.current.lng || 4,
    dist: 1.38,
    targetDist: 1.38,
  });

  const sceneRefs = useRef<{
    oceanSphere: THREE.Mesh;
    pickSphere: THREE.Mesh;
    landEntries: {
      lp: PhysicalLandPolygon;
      mesh: THREE.Mesh;
      coastLine: THREE.LineSegments;
    }[];
    countriesGroup: THREE.Group;
    sliceCache: Map<number, CachedSlice3D>;
    activeRenderedSlices: Set<number>;
    cityRadiusGroup: THREE.Group;
    cityRadiusCache: Map<number, CityRadiusEntry>;
    cities3DGroup: THREE.Group;
    city3DCache: Map<number, City3DPoolEntry>;
    cityObjToCityMap: Map<THREE.Object3D, HistoricalCity>;
    startPin: THREE.Group;
    destPin: THREE.Group;
    pawnGroup: THREE.Group;
    stagecoachRig: StagecoachRig;
    boatRig: BoatRig;
    houseRig: HouseRig;
  } | null>(null);

  const isSlicePolyVisible = (
    s: TerritorySlice,
    polyIdx: number,
    tick: number,
    visMode: CountryVisibilityMode,
    playerK: string,
    enclaveSet: Set<string> | null
  ): boolean => {
    if (tick < s.startTick || tick > s.endTick) return false;
    if (
      visMode === "all_highlighted" ||
      visMode === "single_country_selected"
    ) {
      return true;
    }
    if (visMode === "single_country_only") {
      return s.kingdomId === playerK;
    }
    if (visMode === "enclave_only") {
      if (s.kingdomId !== playerK) return false;
      if (!enclaveSet || enclaveSet.size === 0) return true;
      return enclaveSet.has(`${s.id}:${polyIdx}`);
    }
    return true;
  };

  useEffect(() => {
    const container = webglContainerRef.current;
    if (!container) return;

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, width / height, 0.002, 25);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
      logarithmicDepthBuffer: true,
    });
    renderer.setSize(width, height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    if (overlayCanvasRef.current) {
      overlayCanvasRef.current.width = Math.round(width * dpr);
      overlayCanvasRef.current.height = Math.round(height * dpr);
    }

    scene.add(new THREE.HemisphereLight(0xfffcf2, 0xd8cdb8, 1.55));
    const sunLight = new THREE.DirectionalLight(0xfff6e3, 0.72);
    sunLight.position.set(3.2, 4.2, 4.5);
    scene.add(sunLight);

    // LAYER 0 (R = 0.9980, depthWrite = true): Uniform Deep Dark Blue Ocean
    const oceanSphere = new THREE.Mesh(
      new THREE.SphereGeometry(OCEAN_OCCLUDER_R, 256, 128),
      new THREE.MeshStandardMaterial({
        color: 0x16324f,
        roughness: 1.0,
        metalness: 0.0,
        dithering: true,
        depthWrite: true,
        depthTest: true,
      })
    );
    oceanSphere.renderOrder = 0;
    scene.add(oceanSphere);

    const pickSphere = new THREE.Mesh(
      new THREE.SphereGeometry(MAP_SURFACE_R, 96, 48),
      new THREE.MeshBasicMaterial({ visible: false })
    );

    // LAYER 2 & 5 (R = 1.0000): Physical Land Fill + Single Smooth Coastline Curve
    const landGroup = new THREE.Group();
    scene.add(landGroup);

    const baseLandMat = new THREE.MeshStandardMaterial({
      color: 0xefe3c6,
      roughness: 1.0,
      metalness: 0.0,
      dithering: true,
      depthWrite: false,
      depthTest: true,
    });
    const coastLineMat = new THREE.LineBasicMaterial({
      color: 0x193447,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      depthTest: true,
    });

    const landEntries = lands.map((lp) => {
      const fillGeo = buildSphericalPolygonGeometry(
        lp.rings,
        MAP_SURFACE_R,
        1.6
      );
      const mesh = new THREE.Mesh(fillGeo, baseLandMat);
      mesh.renderOrder = 2;

      const coastGeo = buildSphericalLineGeometry(lp.rings, MAP_SURFACE_R);
      const coastLine = new THREE.LineSegments(coastGeo, coastLineMat);
      coastLine.renderOrder = 5;

      landGroup.add(mesh);
      landGroup.add(coastLine);
      return { lp, mesh, coastLine };
    });

    // LAYER 3 & 4 (R = 1.0000): Country Fills & Inland Borders
    const countriesGroup = new THREE.Group();
    scene.add(countriesGroup);

    // LAYER 6 (R = 1.0000): Clipped City Detection Disks (Disk ∩ Country or Disk ∩ Sea)
    const cityRadiusGroup = new THREE.Group();
    scene.add(cityRadiusGroup);

    // LAYER 7 (R = 1.0000): 3D Stamped Land Dots & V-Shaped Sea Wake (UNDERNEATH 3D ship/coach at renderOrder 11!)
    const MAX_TRAIL_VERTS = 65536;
    const MAX_STAMPED_POINTS = 1000;
    const trailPosBuf = new Float32Array(MAX_TRAIL_VERTS * 3);
    const trailColBuf = new Float32Array(MAX_TRAIL_VERTS * 4);
    const trailPosAttr = new THREE.BufferAttribute(trailPosBuf, 3);
    const trailColAttr = new THREE.BufferAttribute(trailColBuf, 4);
    trailPosAttr.setUsage(THREE.DynamicDrawUsage);
    trailColAttr.setUsage(THREE.DynamicDrawUsage);
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute("position", trailPosAttr);
    trailGeo.setAttribute("aColor", trailColAttr);
    trailGeo.setDrawRange(0, 0);

    const trailMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      vertexShader: `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        attribute vec4 aColor;
        varying vec4 vColor;
        void main() {
          vColor = aColor;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          #include <logdepthbuf_vertex>
        }
      `,
      fragmentShader: `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        varying vec4 vColor;
        void main() {
          #include <logdepthbuf_fragment>
          if (vColor.a <= 0.002) discard;
          gl_FragColor = vColor;
        }
      `,
    });
    const trailMesh = new THREE.Mesh(trailGeo, trailMat);
    trailMesh.renderOrder = 7;
    trailMesh.frustumCulled = false;
    scene.add(trailMesh);

    // LAYER 10 (R = 1.00005): 3D Cities, 3D Player Figure, 3D Wax Pins
    const cities3DGroup = new THREE.Group();
    scene.add(cities3DGroup);

    const startPin = createMapPinMesh(0x2e5938, 0.92, false);
    const destPin = createMapPinMesh(0x9b2219, 1.12, true);
    startPin.renderOrder = 11;
    destPin.renderOrder = 11;
    startPin.visible = false;
    destPin.visible = false;
    scene.add(startPin);
    scene.add(destPin);

    const pawnGroup = new THREE.Group();
    const stagecoachRig = createStagecoachModel();
    const boatRig = createSailingBoatModel();
    const houseRig = createHomesteadHouseModel();
    pawnGroup.add(stagecoachRig.group);
    pawnGroup.add(boatRig.group);
    pawnGroup.add(houseRig.group);
    pawnGroup.traverse((obj) => {
      obj.renderOrder = 11;
    });
    scene.add(pawnGroup);

    sceneRefs.current = {
      oceanSphere,
      pickSphere,
      landEntries,
      countriesGroup,
      sliceCache: new Map(),
      activeRenderedSlices: new Set(),
      cityRadiusGroup,
      cityRadiusCache: new Map(),
      cities3DGroup,
      city3DCache: new Map(),
      cityObjToCityMap: new Map(),
      startPin,
      destPin,
      pawnGroup,
      stagecoachRig,
      boatRig,
      houseRig,
    };

    // Unified Pointer Hit-Testing & Hover Tooltips
    let isDragging = false;
    let dragMoved = false;
    let prevX = 0;
    let prevY = 0;
    const activePointers = new Map<number, { x: number; y: number }>();
    let lastPinchDist = 0;

    const raycaster = new THREE.Raycaster();
    const mouseNDC = new THREE.Vector2();
    const dom = renderer.domElement;

    type HitTarget =
      | { kind: "player"; tooltip: string }
      | { kind: "city"; city: HistoricalCity; tooltip: string }
      | { kind: "path"; pathId: string; tooltip: string }
      | { kind: "country"; kingdomId: string; tooltip: string }
      | null;

    const resolveHitAtClientPos = (
      clientX: number,
      clientY: number
    ): HitTarget => {
      const rect = dom.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const localX = clientX - rect.left;
      const localY = clientY - rect.top;
      if (
        localX < 0 ||
        localY < 0 ||
        localX > rect.width ||
        localY > rect.height
      ) {
        return null;
      }

      mouseNDC.x = (localX / rect.width) * 2 - 1;
      mouseNDC.y = -(localY / rect.height) * 2 + 1;
      raycaster.setFromCamera(mouseNDC, camera);

      const pr = propsRef.current;
      const sr = sceneRefs.current;
      const lp = livePawnRef.current;

      // 1. Reveal Path Polylines (when comparing routes in reveal mode)
      if (
        !pr.isReplayPlaying &&
        pr.revealPaths &&
        pr.revealPaths.length > 0 &&
        pr.onSelectPath &&
        screenRevealPolylinesRef.current.length > 0
      ) {
        let bestPath: { id: string; label: string } | null = null;
        let bestDistSq = 10 * 10;
        for (const poly of screenRevealPolylinesRef.current) {
          const pts = poly.pts;
          for (let i = 0; i < pts.length - 1; i++) {
            const d2 = distToSegmentSq(
              localX,
              localY,
              pts[i][0],
              pts[i][1],
              pts[i + 1][0],
              pts[i + 1][1]
            );
            if (d2 <= bestDistSq) {
              bestDistSq = d2;
              bestPath = { id: poly.id, label: poly.label };
            }
          }
        }
        if (bestPath) {
          return {
            kind: "path",
            pathId: bestPath.id,
            tooltip: `${bestPath.label} — Click to inspect route`,
          };
        }
      }

      // 2. Player 3D Model Hit
      const pawnLabel =
        lp.pawnState === "boat"
          ? "Sailing Vessel"
          : lp.pawnState === "house"
            ? "Homestead"
            : "Stagecoach";

      if (
        pr.onClickPlayer &&
        pr.showPawn3D &&
        screenPawnPosRef.current.modelRendered &&
        sr
      ) {
        const pawnMeshHits = raycaster.intersectObjects(
          sr.pawnGroup.children,
          true
        );
        const dPawnPx = screenPawnPosRef.current.visible
          ? Math.hypot(
              localX - screenPawnPosRef.current.x,
              localY - screenPawnPosRef.current.y
            )
          : 999;

        if (pawnMeshHits.length > 0 || dPawnPx <= 22) {
          return {
            kind: "player",
            tooltip: `Traveler (${pawnLabel}) — Click to select`,
          };
        }
      }

      // 3. 3D City Object Hit
      if (pr.onClickCity && sr) {
        let hitCity: HistoricalCity | null = null;

        const cityMeshHits = raycaster.intersectObjects(
          sr.cities3DGroup.children,
          true
        );
        for (const hit of cityMeshHits) {
          let cur: THREE.Object3D | null = hit.object;
          while (cur) {
            const mapped = sr.cityObjToCityMap.get(cur);
            if (mapped && cur.visible) {
              hitCity = mapped;
              break;
            }
            cur = cur.parent;
          }
          if (hitCity) break;
        }

        if (!hitCity) {
          let bestPx = 19;
          for (const ct of screenCityTargetsRef.current) {
            const d = Math.hypot(localX - ct.x, localY - ct.y);
            if (d <= bestPx) {
              bestPx = d;
              hitCity = ct.city;
            }
          }
        }

        if (hitCity) {
          if (
            pr.onClickPlayer &&
            pr.showPawn3D &&
            hitCity.id === pr.currentCityId &&
            pr.selectedCityId === hitCity.id &&
            !pr.isPlayerSelected
          ) {
            return {
              kind: "player",
              tooltip: `Traveler in ${hitCity.name} — Click to select traveler`,
            };
          }

          const kId = cityStateAtTick(hitCity, pr.currentTick).k;
          const kName = getKingdomDisplayName(
            kId,
            pr.currentTick,
            pr.meta.kingdoms[kId]?.name
          );
          const insideNote =
            pr.showPawn3D && hitCity.id === pr.currentCityId
              ? " · Traveler in city"
              : "";
          return {
            kind: "city",
            city: hitCity,
            tooltip: `${hitCity.name} (${kName})${insideNote} — Click to select city`,
          };
        }
      }

      // 4. Country Polygon Hit on R = 1.0000 Pick Sphere
      if (pr.onClickCountry && sr) {
        const sphereHits = raycaster.intersectObject(sr.pickSphere, false);
        if (sphereHits.length > 0) {
          const hp = sphereHits[0].point;
          const r = hp.length() || 1;
          const phi = Math.acos(Math.max(-1, Math.min(1, hp.y / r)));
          const clickLat = 90 - (phi * 180) / Math.PI;
          let clickLng = (Math.atan2(hp.z, -hp.x) * 180) / Math.PI - 180;
          if (clickLng < -180) clickLng += 360;
          if (clickLng > 180) clickLng -= 360;

          for (let i = 0; i < pr.slices.length; i++) {
            const s = pr.slices[i];
            if (pr.currentTick < s.startTick || pr.currentTick > s.endTick) {
              continue;
            }
            if (!pointInSlice(clickLng, clickLat, s)) continue;

            let anyVis = false;
            for (let pIdx = 0; pIdx < s.rings.length; pIdx++) {
              if (
                isSlicePolyVisible(
                  s,
                  pIdx,
                  pr.currentTick,
                  pr.countryVisibilityMode,
                  pr.playerKingdomId,
                  pr.allowedEnclaveSlicePolys
                )
              ) {
                anyVis = true;
                break;
              }
            }
            if (!anyVis) continue;

            const kName = getKingdomDisplayName(
              s.kingdomId,
              pr.currentTick,
              pr.meta.kingdoms[s.kingdomId]?.name || s.territoryName
            );
            return {
              kind: "country",
              kingdomId: s.kingdomId,
              tooltip: `${kName} — Click to select country`,
            };
          }
        }
      }

      return null;
    };

    const hideTooltip = () => {
      if (tooltipDivRef.current) {
        tooltipDivRef.current.style.opacity = "0";
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activePointers.size === 1) {
        isDragging = true;
        dragMoved = false;
        prevX = e.clientX;
        prevY = e.clientY;
      } else if (activePointers.size === 2) {
        const pts = Array.from(activePointers.values());
        lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (activePointers.has(e.pointerId)) {
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      if (!isDragging && activePointers.size === 0 && e.pointerType !== "touch") {
        if (e.target !== dom) {
          hideTooltip();
          return;
        }
        const hit = resolveHitAtClientPos(e.clientX, e.clientY);
        if (hit) {
          dom.style.cursor = "pointer";
          if (tooltipDivRef.current) {
            tooltipDivRef.current.textContent = hit.tooltip;
            const tx = Math.min(window.innerWidth - 260, e.clientX + 14);
            const ty = Math.max(12, e.clientY + 14);
            tooltipDivRef.current.style.transform = `translate3d(${Math.round(tx)}px, ${Math.round(ty)}px, 0)`;
            tooltipDivRef.current.style.opacity = "1";
          }
        } else {
          dom.style.cursor = "grab";
          hideTooltip();
        }
        return;
      }

      if (activePointers.size === 2) {
        hideTooltip();
        const pts = Array.from(activePointers.values());
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (lastPinchDist > 0) {
          const ratio = lastPinchDist / dist;
          const alt = Math.max(
            0.02,
            camSphericalRef.current.targetDist - 1.0
          );
          camSphericalRef.current.targetDist =
            1.0 + Math.max(0.022, Math.min(2.2, alt * ratio));
        }
        lastPinchDist = dist;
        dragMoved = true;
        return;
      }

      if (!isDragging) return;
      const dx = e.clientX - prevX;
      const dy = e.clientY - prevY;
      if (Math.hypot(dx, dy) > 4) {
        dragMoved = true;
        dom.style.cursor = "grabbing";
        hideTooltip();
        if (propsRef.current.followPawn) {
          propsRef.current.onFollowChange(false);
        }
      }
      prevX = e.clientX;
      prevY = e.clientY;

      if (dragMoved) {
        const zoomStepRad =
          (camSphericalRef.current.dist - 1.0) * 0.165 * (Math.PI / 180);
        const [tx, ty, tz] = latLngToVec3(
          camSphericalRef.current.targetLat,
          camSphericalRef.current.targetLng,
          1.0
        );
        const tVec = new THREE.Vector3(tx, ty, tz);
        tVec
          .addScaledVector(camEast, -dx * zoomStepRad)
          .addScaledVector(camNorth, dy * zoomStepRad)
          .normalize();
        const nextLat =
          Math.asin(THREE.MathUtils.clamp(tVec.y, -1, 1)) * (180 / Math.PI);
        const nextLng =
          ((Math.atan2(tVec.z, -tVec.x) * (180 / Math.PI) - 180 + 540) % 360) -
          180;
        camSphericalRef.current.targetLat = Math.max(
          -89.95,
          Math.min(89.95, nextLat)
        );
        camSphericalRef.current.targetLng = nextLng;
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      activePointers.delete(e.pointerId);
      if (activePointers.size < 2) lastPinchDist = 0;
      if (activePointers.size === 0) {
        if (isDragging && !dragMoved) {
          const pr = propsRef.current;
          const hit = resolveHitAtClientPos(e.clientX, e.clientY);
          if (hit) {
            if (hit.kind === "path" && pr.onSelectPath) {
              pr.onSelectPath(hit.pathId);
            } else if (hit.kind === "player" && pr.onClickPlayer) {
              pr.onClickPlayer();
            } else if (hit.kind === "city" && pr.onClickCity) {
              pr.onClickCity(hit.city);
            } else if (hit.kind === "country" && pr.onClickCountry) {
              pr.onClickCountry(hit.kingdomId);
            }
          } else if (pr.onClickEmpty) {
            pr.onClickEmpty();
          }
        }
        isDragging = false;
        dom.style.cursor = "grab";
      }
    };

    const onPointerLeave = () => {
      hideTooltip();
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const alt = Math.max(0.02, camSphericalRef.current.targetDist - 1.0);
      const nextAlt = Math.max(
        0.022,
        Math.min(2.2, alt * (1 + e.deltaY * 0.0014))
      );
      camSphericalRef.current.targetDist = 1.0 + nextAlt;
    };

    dom.addEventListener("pointerdown", onPointerDown);
    dom.addEventListener("pointerleave", onPointerLeave);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    dom.addEventListener("wheel", onWheel, { passive: false });

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      const curDpr = Math.min(window.devicePixelRatio || 1, 2);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      if (overlayCanvasRef.current) {
        overlayCanvasRef.current.width = Math.round(w * curDpr);
        overlayCanvasRef.current.height = Math.round(h * curDpr);
      }
    };
    window.addEventListener("resize", onResize);

    // 60 FPS Render Loop
    let animId = 0;
    let wheelAngle = 0;
    const worldUp = new THREE.Vector3(0, 1, 0);
    const focusVec = new THREE.Vector3();
    const focusNormal = new THREE.Vector3();
    const camEast = new THREE.Vector3();
    const camNorth = new THREE.Vector3();
    const camPos = new THREE.Vector3();
    const camUp = new THREE.Vector3();
    const projVec = new THREE.Vector3();
    const surfVec = new THREE.Vector3();
    const toCamVec = new THREE.Vector3();

    const pawnPosVec = new THREE.Vector3();
    const pawnEast = new THREE.Vector3();
    const pawnNorth = new THREE.Vector3();
    const tmpNorm = new THREE.Vector3();
    const tmpEast = new THREE.Vector3();
    const tmpNorth = new THREE.Vector3();
    const tmpBasis = new THREE.Matrix4();

    const projectLatLngToScreen = (
      lat: number,
      lng: number,
      radius: number,
      screenW: number,
      screenH: number
    ): { x: number; y: number; visible: boolean } => {
      const [vx, vy, vz] = latLngToVec3(lat, lng, radius);
      surfVec.set(vx, vy, vz);
      toCamVec.copy(camera.position).sub(surfVec);
      if (surfVec.dot(toCamVec) <= 0.001) {
        return { x: -999, y: -999, visible: false };
      }
      projVec.copy(surfVec).project(camera);
      if (projVec.z < -1 || projVec.z > 1) {
        return { x: -999, y: -999, visible: false };
      }
      return {
        x: (projVec.x * 0.5 + 0.5) * screenW,
        y: (-projVec.y * 0.5 + 0.5) * screenH,
        visible: true,
      };
    };

    interface StampedTrailPoint {
      lat: number;
      lng: number;
      pos: [number, number, number];
      right: [number, number, number];
      forward: [number, number, number];
      stampedAtMs: number;
      rgb: [number, number, number];
      isSea: boolean;
      legId: number;
    }

    const stampedTrailPoints: StampedTrailPoint[] = [];
    let lastStampedPos: { lat: number; lng: number } | null = null;
    let activeTrailKey: string | null = null;
    let lastLiveTrailLen = 0;
    let currentTrailLegId = 0;
    let lastStampedIsSea: boolean | null = null;

    const resetStampedTrail = () => {
      stampedTrailPoints.length = 0;
      lastStampedPos = null;
      activeTrailKey = null;
      lastLiveTrailLen = 0;
      lastStampedIsSea = null;
      trailGeo.setDrawRange(0, 0);
    };

    const computeTangentBasis = (
      pos: [number, number, number],
      bearingRad: number
    ): {
      right: [number, number, number];
      forward: [number, number, number];
    } => {
      const len = Math.hypot(pos[0], pos[1], pos[2]) || 1;
      const nx = pos[0] / len;
      const ny = pos[1] / len;
      const nz = pos[2] / len;

      // Local East = normalize(worldUp x normal) = normalize((nz, 0, -nx))
      let ex = nz;
      let ey = 0;
      let ez = -nx;
      const eLen = Math.hypot(ex, ey, ez);
      if (eLen < 1e-5) {
        ex = 1;
        ey = 0;
        ez = 0;
      } else {
        ex /= eLen;
        ez /= eLen;
      }
      // Local North = normal x East
      const nox = ny * ez - nz * ey;
      const noy = nz * ex - nx * ez;
      const noz = nx * ey - ny * ex;

      const sinB = Math.sin(bearingRad);
      const cosB = Math.cos(bearingRad);
      let fx = nox * cosB + ex * sinB;
      let fy = noy * cosB + ey * sinB;
      let fz = noz * cosB + ez * sinB;
      const fLen = Math.hypot(fx, fy, fz) || 1;
      fx /= fLen;
      fy /= fLen;
      fz /= fLen;

      // Right = forward x normal
      let rx = fy * nz - fz * ny;
      let ry = fz * nx - fx * nz;
      let rz = fx * ny - fy * nx;
      const rLen = Math.hypot(rx, ry, rz) || 1;
      rx /= rLen;
      ry /= rLen;
      rz /= rLen;

      return {
        right: [rx, ry, rz],
        forward: [fx, fy, fz],
      };
    };

    /**
     * Stamps fixed 3D trail points onto the globe (rendered at renderOrder 7,
     * underneath the 3D ship/stagecoach at renderOrder 11).
     * - On land: crisp circular dots fixed on the map, fading out over 10s.
     * - At sea: diverging V-shaped water wake cut behind the boat, expanding and
     *   fading out over the same 10s duration.
     */
    const updateStampedTrail3D = (
      trailKey: string,
      liveTrailLen: number,
      headLat: number,
      headLng: number,
      headBearingRad: number,
      headSpeedRatio: number,
      isSeaNow: boolean,
      rgb: [number, number, number],
      nowMs: number,
      altitude: number,
      miniScale: number
    ) => {
      if (
        activeTrailKey !== trailKey ||
        (liveTrailLen > 0 && liveTrailLen < lastLiveTrailLen)
      ) {
        stampedTrailPoints.length = 0;
        lastStampedPos = { lat: headLat, lng: headLng };
        activeTrailKey = trailKey;
        lastLiveTrailLen = liveTrailLen;
        currentTrailLegId++;
        lastStampedIsSea = isSeaNow;
      } else {
        lastLiveTrailLen = liveTrailLen;
      }

      if (lastStampedIsSea !== null && lastStampedIsSea !== isSeaNow) {
        currentTrailLegId++;
        lastStampedIsSea = isSeaNow;
        lastStampedPos = { lat: headLat, lng: headLng };
      }

      if (!lastStampedPos) {
        lastStampedPos = { lat: headLat, lng: headLng };
        lastStampedIsSea = isSeaNow;
      }

      const segKm = haversineKm(
        lastStampedPos.lat,
        lastStampedPos.lng,
        headLat,
        headLng
      );

      const isReplayMode = trailKey.startsWith("replay:");
      if (!isReplayMode && segKm > 1500) {
        // Live gameplay teleport / round reset
        stampedTrailPoints.length = 0;
        lastStampedPos = { lat: headLat, lng: headLng };
        currentTrailLegId++;
      } else {
        const landSpacingKm = Math.max(18, Math.min(55, 14 + altitude * 85));
        const baseSpacingKm = isSeaNow
          ? Math.max(8, Math.min(48, 48 * miniScale))
          : landSpacingKm;

        if (segKm >= baseSpacingKm) {
          const p0 = latLngToVec3(
            lastStampedPos.lat,
            lastStampedPos.lng,
            MAP_SURFACE_R
          );
          const p1 = latLngToVec3(headLat, headLng, MAP_SURFACE_R);

          // Ensure fast replay speeds never lag behind `headLat/headLng` (always reach the head!)
          const maxStepsPerFrame = isReplayMode ? 16 : 24;
          const rawSteps = Math.floor(segKm / baseSpacingKm);
          const numNew = Math.max(1, Math.min(maxStepsPerFrame, rawSteps));
          const effSpacingKm =
            rawSteps > maxStepsPerFrame ? segKm / numNew : baseSpacingKm;
          let lastLat = lastStampedPos.lat;
          let lastLng = lastStampedPos.lng;

          for (let k = 1; k <= numNew; k++) {
            const f = Math.min(1, (k * effSpacingKm) / segKm);
            // Slerp-like 3D chord interpolation projected to unit sphere (polar-safe!)
            const ix = p0[0] + (p1[0] - p0[0]) * f;
            const iy = p0[1] + (p1[1] - p0[1]) * f;
            const iz = p0[2] + (p1[2] - p0[2]) * f;
            const ilen = Math.hypot(ix, iy, iz) || 1;
            const px = (ix / ilen) * MAP_SURFACE_R;
            const py = (iy / ilen) * MAP_SURFACE_R;
            const pz = (iz / ilen) * MAP_SURFACE_R;

            const sLat =
              Math.asin(Math.max(-1, Math.min(1, py / MAP_SURFACE_R))) *
              (180 / Math.PI);
            const sLng = Math.atan2(pz, -px) * (180 / Math.PI) - 180;
            const normLng = ((sLng + 540) % 360) - 180;

            // Compute tangent forward along chord projected onto sphere tangent plane
            const nx = px / MAP_SURFACE_R;
            const ny = py / MAP_SURFACE_R;
            const nz = pz / MAP_SURFACE_R;
            const dx = p1[0] - p0[0];
            const dy = p1[1] - p0[1];
            const dz = p1[2] - p0[2];
            const dotN = dx * nx + dy * ny + dz * nz;
            let fx = dx - dotN * nx;
            let fy = dy - dotN * ny;
            let fz = dz - dotN * nz;
            const fLen = Math.hypot(fx, fy, fz);

            let right: [number, number, number];
            let forward: [number, number, number];
            if (fLen > 1e-6) {
              fx /= fLen;
              fy /= fLen;
              fz /= fLen;
              let rx = fy * nz - fz * ny;
              let ry = fz * nx - fx * nz;
              let rz = fx * ny - fy * nx;
              const rLen = Math.hypot(rx, ry, rz) || 1;
              right = [rx / rLen, ry / rLen, rz / rLen];
              forward = [fx, fy, fz];
            } else {
              const basis = computeTangentBasis([px, py, pz], headBearingRad);
              right = basis.right;
              forward = basis.forward;
            }

            stampedTrailPoints.push({
              lat: sLat,
              lng: normLng,
              pos: [px, py, pz],
              right,
              forward,
              stampedAtMs: nowMs,
              rgb,
              isSea: isSeaNow,
              legId: currentTrailLegId,
            });
            lastLat = sLat;
            lastLng = normLng;
          }

          lastStampedPos = { lat: lastLat, lng: lastLng };
        }
      }

      // Prune points that have completely faded out (>= 10s) and cap buffer to keep newest points!
      let firstAlive = 0;
      while (
        firstAlive < stampedTrailPoints.length &&
        nowMs - stampedTrailPoints[firstAlive].stampedAtMs >=
          TRAIL_FADE_DURATION_MS
      ) {
        firstAlive++;
      }
      if (firstAlive > 0) {
        stampedTrailPoints.splice(0, firstAlive);
      }
      if (stampedTrailPoints.length > MAX_STAMPED_POINTS) {
        stampedTrailPoints.splice(
          0,
          stampedTrailPoints.length - MAX_STAMPED_POINTS
        );
      }

      if (stampedTrailPoints.length === 0 && !(isSeaNow && headSpeedRatio > 0.02)) {
        trailGeo.setDrawRange(0, 0);
        return;
      }

      let vCount = 0;
      const pushVert = (
        x: number,
        y: number,
        z: number,
        r: number,
        g: number,
        b: number,
        a: number
      ) => {
        if (vCount >= MAX_TRAIL_VERTS) return;
        const p3 = vCount * 3;
        const c4 = vCount * 4;
        // Project onto exact MAP_SURFACE_R so it never dips below oceanSphere
        const l = Math.hypot(x, y, z) || 1;
        const s = MAP_SURFACE_R / l;
        trailPosBuf[p3] = x * s;
        trailPosBuf[p3 + 1] = y * s;
        trailPosBuf[p3 + 2] = z * s;
        trailColBuf[c4] = r;
        trailColBuf[c4 + 1] = g;
        trailColBuf[c4 + 2] = b;
        trailColBuf[c4 + 3] = a;
        vCount++;
      };

      const pushDisc = (
        cx: number,
        cy: number,
        cz: number,
        rx: number,
        ry: number,
        rz: number,
        fx: number,
        fy: number,
        fz: number,
        rad: number,
        cr: number,
        cg: number,
        cb: number,
        ca: number
      ) => {
        const segs = 10;
        if (vCount + segs * 3 > MAX_TRAIL_VERTS) return;
        for (let s = 0; s < segs; s++) {
          const a0 = (s / segs) * Math.PI * 2;
          const a1 = ((s + 1) / segs) * Math.PI * 2;
          const c0 = Math.cos(a0) * rad;
          const s0 = Math.sin(a0) * rad;
          const c1 = Math.cos(a1) * rad;
          const s1 = Math.sin(a1) * rad;
          pushVert(cx, cy, cz, cr, cg, cb, ca);
          pushVert(
            cx + rx * c0 + fx * s0,
            cy + ry * c0 + fy * s0,
            cz + rz * c0 + fz * s0,
            cr,
            cg,
            cb,
            ca
          );
          pushVert(
            cx + rx * c1 + fx * s1,
            cy + ry * c1 + fy * s1,
            cz + rz * c1 + fz * s1,
            cr,
            cg,
            cb,
            ca
          );
        }
      };

      const baseDotR = 0.00185 * miniScale;

      // 1. Emit land dots (oldest first)
      for (let i = 0; i < stampedTrailPoints.length; i++) {
        const pt = stampedTrailPoints[i];
        if (pt.isSea) continue;
        const ageMs = nowMs - pt.stampedAtMs;
        if (ageMs < 0 || ageMs >= TRAIL_FADE_DURATION_MS) continue;
        const life = Math.max(0, 1 - ageMs / TRAIL_FADE_DURATION_MS);
        const r = baseDotR * (0.28 + 0.72 * Math.pow(life, 0.75));
        const alpha = 0.9 * Math.pow(life, 0.85);

        // Warm parchment halo
        pushDisc(
          pt.pos[0],
          pt.pos[1],
          pt.pos[2],
          pt.right[0],
          pt.right[1],
          pt.right[2],
          pt.forward[0],
          pt.forward[1],
          pt.forward[2],
          r * 1.32,
          248 / 255,
          241 / 255,
          224 / 255,
          alpha * 0.65
        );
        // Core dot
        pushDisc(
          pt.pos[0],
          pt.pos[1],
          pt.pos[2],
          pt.right[0],
          pt.right[1],
          pt.right[2],
          pt.forward[0],
          pt.forward[1],
          pt.forward[2],
          r,
          pt.rgb[0] / 255,
          pt.rgb[1] / 255,
          pt.rgb[2] / 255,
          alpha
        );
      }

      // 2. Emit decoupled, feathered V-shaped water wake ripples (clean at any speed or turn angle!)
      const emitFeatheredArm = (
        cx: number,
        cy: number,
        cz: number,
        dirX: number,
        dirY: number,
        dirZ: number,
        perpX: number,
        perpY: number,
        perpZ: number,
        length: number,
        halfW: number,
        cr: number,
        cg: number,
        cb: number,
        peakAlpha: number
      ) => {
        // 3 stations along the stroke: start (0), mid (0.42), end (1.0)
        // Tapering both width and alpha to 0 at both ends eliminates all harsh polygon joints!
        const pStart: [number, number, number] = [cx, cy, cz];
        const mx = cx + dirX * (length * 0.42);
        const my = cy + dirY * (length * 0.42);
        const mz = cz + dirZ * (length * 0.42);
        const pEnd: [number, number, number] = [
          cx + dirX * length,
          cy + dirY * length,
          cz + dirZ * length,
        ];

        const mL: [number, number, number] = [
          mx - perpX * halfW,
          my - perpY * halfW,
          mz - perpZ * halfW,
        ];
        const mR: [number, number, number] = [
          mx + perpX * halfW,
          my + perpY * halfW,
          mz + perpZ * halfW,
        ];
        const mC: [number, number, number] = [mx, my, mz];

        // 4 triangles forming a diamond with bright centerline fading to 0 at edges & tips
        if (vCount + 12 > MAX_TRAIL_VERTS) return;
        // Front-left
        pushVert(pStart[0], pStart[1], pStart[2], cr, cg, cb, 0);
        pushVert(mC[0], mC[1], mC[2], cr, cg, cb, peakAlpha);
        pushVert(mL[0], mL[1], mL[2], cr, cg, cb, 0);
        // Front-right
        pushVert(pStart[0], pStart[1], pStart[2], cr, cg, cb, 0);
        pushVert(mR[0], mR[1], mR[2], cr, cg, cb, 0);
        pushVert(mC[0], mC[1], mC[2], cr, cg, cb, peakAlpha);
        // Back-left
        pushVert(mC[0], mC[1], mC[2], cr, cg, cb, peakAlpha);
        pushVert(pEnd[0], pEnd[1], pEnd[2], cr, cg, cb, 0);
        pushVert(mL[0], mL[1], mL[2], cr, cg, cb, 0);
        // Back-right
        pushVert(mC[0], mC[1], mC[2], cr, cg, cb, peakAlpha);
        pushVert(mR[0], mR[1], mR[2], cr, cg, cb, 0);
        pushVert(pEnd[0], pEnd[1], pEnd[2], cr, cg, cb, 0);
      };

      const emitSeaWakeChevron = (
        pos: [number, number, number],
        right: [number, number, number],
        forward: [number, number, number],
        ageFrac: number
      ) => {
        const life = Math.max(0, 1 - ageFrac);
        const crestAlpha = 0.8 * Math.pow(life, 0.95);
        const washAlpha = 0.34 * Math.pow(life, 1.1);
        if (crestAlpha < 0.005) return;

        // Lateral separation grows gently with age (bounded so slow movement & sharp turns stay crisp)
        const latShift =
          (0.0011 + 0.0046 * Math.pow(ageFrac, 0.68)) * miniScale;
        const armLen =
          (0.0044 + 0.0042 * Math.pow(ageFrac, 0.6)) * miniScale;
        const crestHalfW =
          (0.00055 + 0.0006 * Math.pow(ageFrac, 0.55)) * miniScale;
        const washHalfW = crestHalfW * 2.2;

        // Swept-back V angle (~26 deg outward from -forward)
        const sinA = 0.438;
        const cosA = 0.899;

        for (const sideSign of [-1, 1]) {
          // Arm direction: backward (-forward) + outward (sideSign * right)
          const dx = -forward[0] * cosA + right[0] * (sideSign * sinA);
          const dy = -forward[1] * cosA + right[1] * (sideSign * sinA);
          const dz = -forward[2] * cosA + right[2] * (sideSign * sinA);

          // Perpendicular in tangent plane: forward * sinA + right * (sideSign * cosA)
          const px = forward[0] * sinA + right[0] * (sideSign * cosA);
          const py = forward[1] * sinA + right[1] * (sideSign * cosA);
          const pz = forward[2] * sinA + right[2] * (sideSign * cosA);

          // Origin of this arm: slightly ahead along +forward and offset laterally by latShift
          const ox =
            pos[0] + right[0] * (sideSign * latShift) + forward[0] * (armLen * 0.18);
          const oy =
            pos[1] + right[1] * (sideSign * latShift) + forward[1] * (armLen * 0.18);
          const oz =
            pos[2] + right[2] * (sideSign * latShift) + forward[2] * (armLen * 0.18);

          // Soft pale-cyan water wash under the white crest
          emitFeatheredArm(
            ox,
            oy,
            oz,
            dx,
            dy,
            dz,
            px,
            py,
            pz,
            armLen * 1.12,
            washHalfW,
            0.55,
            0.84,
            0.97,
            washAlpha
          );
          // Crisp bright-white foam V-cut crest
          emitFeatheredArm(
            ox,
            oy,
            oz,
            dx,
            dy,
            dz,
            px,
            py,
            pz,
            armLen,
            crestHalfW,
            0.92,
            0.98,
            1.0,
            crestAlpha
          );
        }
      };

      for (let i = 0; i < stampedTrailPoints.length; i++) {
        const pt = stampedTrailPoints[i];
        if (!pt.isSea) continue;
        const ageMs = nowMs - pt.stampedAtMs;
        if (ageMs < 0 || ageMs >= TRAIL_FADE_DURATION_MS) continue;
        const ageFrac = Math.min(1, Math.max(0, ageMs / TRAIL_FADE_DURATION_MS));
        emitSeaWakeChevron(pt.pos, pt.right, pt.forward, ageFrac);
      }

      // Live bow/stern water cut right underneath the moving boat
      if (isSeaNow && headSpeedRatio > 0.02) {
        const headPos = latLngToVec3(headLat, headLng, MAP_SURFACE_R);
        const headBasis = computeTangentBasis(headPos, headBearingRad);
        emitSeaWakeChevron(headPos, headBasis.right, headBasis.forward, 0);
      }

      trailPosAttr.needsUpdate = true;
      trailColAttr.needsUpdate = true;
      trailGeo.setDrawRange(0, vCount);
    };

    /**
     * Draws clean 2D stippled comparison routes on `overlayCanvas` when comparing all paths in Reveal
     */
    const drawStaticComparisonDots2D = (
      ctx: CanvasRenderingContext2D,
      pts: CompactPathPoint[],
      rgb: [number, number, number],
      isEmphasized: boolean,
      baseOpacity: number,
      altitude: number,
      screenW: number,
      screenH: number
    ) => {
      if (!pts || pts.length < 2) return;
      const spacingKm = Math.max(24, Math.min(68, 20 + altitude * 95));
      const dotR = isEmphasized
        ? altitude < 0.25
          ? 3.1
          : 2.5
        : altitude < 0.25
          ? 2.1
          : 1.75;

      let cumKm = 0;
      let nextKm = 0;

      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        if (!a || !b) continue;
        const segKm = haversineKm(a.lat, a.lng, b.lat, b.lng);
        if (segKm < 0.5) continue;

        let dLng = b.lng - a.lng;
        if (dLng > 180) dLng -= 360;
        if (dLng < -180) dLng += 360;
        const dLat = b.lat - a.lat;

        while (nextKm <= cumKm + segKm) {
          const f = (nextKm - cumKm) / segKm;
          const lat = a.lat + dLat * f;
          let lng = a.lng + dLng * f;
          if (lng > 180) lng -= 360;
          if (lng < -180) lng += 360;
          const scr = projectLatLngToScreen(
            lat,
            lng,
            MAP_SURFACE_R,
            screenW,
            screenH
          );
          if (scr.visible) {
            if (isEmphasized) {
              ctx.fillStyle = `rgba(248, 241, 224, ${(baseOpacity * 0.6).toFixed(2)})`;
              ctx.beginPath();
              ctx.arc(scr.x, scr.y, dotR + 0.8, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${baseOpacity.toFixed(2)})`;
            ctx.beginPath();
            ctx.arc(scr.x, scr.y, dotR, 0, Math.PI * 2);
            ctx.fill();
          }
          nextKm += spacingKm;
        }
        cumKm += segKm;
      }
    };

    // Polar-safe 3D camera state (parallel-transported north avoids gimbal spin at poles)
    const [initFx, initFy, initFz] = latLngToVec3(
      camSphericalRef.current.lat,
      camSphericalRef.current.lng,
      1.0
    );
    const curFocusDir = new THREE.Vector3(initFx, initFy, initFz).normalize();
    const targetFocusDir = new THREE.Vector3();
    const pawnFocusDir = new THREE.Vector3();
    const camNorthState = new THREE.Vector3(0, 1, 0);
    {
      const initEast = new THREE.Vector3().crossVectors(worldUp, curFocusDir);
      if (initEast.lengthSq() > 1e-6) {
        initEast.normalize();
        camNorthState.crossVectors(curFocusDir, initEast).normalize();
      }
    }
    const geoEastTmp = new THREE.Vector3();
    const geoNorthTmp = new THREE.Vector3();
    const screenUpAtPawn = new THREE.Vector3();

    const animate = (timeMs: number) => {
      animId = requestAnimationFrame(animate);
      const pr = propsRef.current;
      const cs = camSphericalRef.current;
      const lp = livePawnRef.current;

      // Polar-safe 3D Angular Deadzone ("Wiggle Room")
      const [tfx, tfy, tfz] = latLngToVec3(cs.targetLat, cs.targetLng, 1.0);
      targetFocusDir.set(tfx, tfy, tfz).normalize();

      if (pr.followPawn && (pr.showPawn3D || pr.selectedCityHasSmoke)) {
        const [pfx, pfy, pfz] = latLngToVec3(lp.lat, lp.lng, 1.0);
        pawnFocusDir.set(pfx, pfy, pfz).normalize();
        const angSepDeg =
          Math.acos(THREE.MathUtils.clamp(targetFocusDir.dot(pawnFocusDir), -1, 1)) *
          (180 / Math.PI);

        const deadzoneDeg = Math.max(
          0.7,
          Math.min(9.5, (cs.dist - 1.0) * 9.0)
        );
        if (angSepDeg > deadzoneDeg) {
          const pullFrac = (angSepDeg - deadzoneDeg) / angSepDeg;
          targetFocusDir.lerp(pawnFocusDir, pullFrac).normalize();
          cs.targetLat = Math.max(
            -89.95,
            Math.min(
              89.95,
              Math.asin(THREE.MathUtils.clamp(targetFocusDir.y, -1, 1)) *
                (180 / Math.PI)
            )
          );
          cs.targetLng =
            ((Math.atan2(targetFocusDir.z, -targetFocusDir.x) *
              (180 / Math.PI) -
              180 +
              540) %
              360) -
            180;
        }
      }

      // Smooth 3D great-circle camera interpolation (zero longitude whip near poles!)
      curFocusDir.lerp(targetFocusDir, 0.16).normalize();
      cs.lat =
        Math.asin(THREE.MathUtils.clamp(curFocusDir.y, -1, 1)) *
        (180 / Math.PI);
      cs.lng =
        ((Math.atan2(curFocusDir.z, -curFocusDir.x) * (180 / Math.PI) -
          180 +
          540) %
          360) -
        180;
      cs.dist += (cs.targetDist - cs.dist) * 0.16;

      const altitude = Math.max(0.02, cs.dist - 1.0);
      lp.altitudeOut = altitude;

      // Tilted 3D Perspective Camera with parallel-transported up/north near poles
      focusNormal.copy(curFocusDir);
      focusVec.copy(focusNormal).multiplyScalar(MAP_SURFACE_R);

      // Parallel-transport previous camNorth onto tangent plane of focusNormal
      camNorth
        .copy(camNorthState)
        .addScaledVector(focusNormal, -camNorthState.dot(focusNormal));
      if (camNorth.lengthSq() < 1e-6) {
        geoEastTmp.crossVectors(worldUp, focusNormal);
        if (geoEastTmp.lengthSq() < 1e-6) geoEastTmp.set(1, 0, 0);
        else geoEastTmp.normalize();
        camNorth.crossVectors(focusNormal, geoEastTmp).normalize();
      } else {
        camNorth.normalize();
      }

      // Gently relax toward true geographic North when away from poles (|lat| < 70 deg)
      const absY = Math.abs(focusNormal.y);
      if (absY < 0.94) {
        geoEastTmp.crossVectors(worldUp, focusNormal);
        if (geoEastTmp.lengthSq() > 1e-6) {
          geoEastTmp.normalize();
          geoNorthTmp.crossVectors(focusNormal, geoEastTmp).normalize();
          const tPolar = THREE.MathUtils.clamp((absY - 0.82) / 0.12, 0, 1);
          const relax = 0.08 * (1 - tPolar * tPolar * (3 - 2 * tPolar));
          if (relax > 1e-4) {
            camNorth.lerp(geoNorthTmp, relax);
            camNorth
              .addScaledVector(focusNormal, -camNorth.dot(focusNormal))
              .normalize();
          }
        }
      }
      camNorthState.copy(camNorth);
      camEast.crossVectors(camNorth, focusNormal).normalize();

      // Expose screen-up heading relative to geographic North at the pawn so WASD/joystick
      // steering stays screen-consistent when crossing directly over the North Pole
      const [lpx, lpy, lpz] = latLngToVec3(lp.lat, lp.lng, 1.0);
      pawnFocusDir.set(lpx, lpy, lpz).normalize();
      geoEastTmp.crossVectors(worldUp, pawnFocusDir);
      if (geoEastTmp.lengthSq() > 1e-6) {
        geoEastTmp.normalize();
        geoNorthTmp.crossVectors(pawnFocusDir, geoEastTmp).normalize();
        screenUpAtPawn
          .copy(camNorth)
          .addScaledVector(pawnFocusDir, -camNorth.dot(pawnFocusDir));
        if (screenUpAtPawn.lengthSq() > 1e-6) {
          screenUpAtPawn.normalize();
          lp.camHeadingRad = Math.atan2(
            screenUpAtPawn.dot(geoEastTmp),
            screenUpAtPawn.dot(geoNorthTmp)
          );
        }
      }

      const tiltRad = THREE.MathUtils.clamp(
        0.58 - Math.max(0, altitude - 0.45) * 0.32,
        0.16,
        0.58
      );
      const sinT = Math.sin(tiltRad);
      const cosT = Math.cos(tiltRad);

      camPos
        .copy(focusVec)
        .addScaledVector(focusNormal, altitude * cosT)
        .addScaledVector(camNorth, -altitude * sinT);
      camUp
        .copy(focusNormal)
        .multiplyScalar(sinT)
        .addScaledVector(camNorth, cosT)
        .normalize();

      camera.position.copy(camPos);
      camera.up.copy(camUp);
      camera.lookAt(focusVec);
      camera.updateMatrixWorld();

      const sr = sceneRefs.current;
      let pawnModelRendered = false;

      if (sr) {
        const miniScale = Math.max(
          0.14,
          Math.min(1.15, 0.1 + altitude * 0.88)
        );

        // 1. Collect All Visible 3D Cities
        const visibleCityIds = new Set<number>();
        pr.highlightedCityIds.forEach((cid) => {
          if (pr.meta.cities[cid]) visibleCityIds.add(cid);
        });
        if (pr.selectedCityId !== null && pr.meta.cities[pr.selectedCityId]) {
          visibleCityIds.add(pr.selectedCityId);
        }

        sr.city3DCache.forEach((entry, cid) => {
          if (!visibleCityIds.has(cid)) {
            entry.rig.group.visible = false;
          }
        });

        let minVisibleCityDistKm = Infinity;

        visibleCityIds.forEach((cid) => {
          const city = pr.meta.cities[cid];
          let entry = sr.city3DCache.get(cid);
          if (!entry) {
            const rig = createSelectedCityModel();
            rig.group.traverse((obj) => {
              obj.renderOrder = 10;
              sr.cityObjToCityMap.set(obj, city);
            });
            sr.cities3DGroup.add(rig.group);
            entry = { rig, cityId: cid };
            sr.city3DCache.set(cid, entry);
          }

          const [cx, cy, cz] = latLngToVec3(
            city.lat,
            city.lng,
            MINIATURE_SURFACE_R
          );
          entry.rig.group.position.set(cx, cy, cz);
          tmpNorm.set(cx, cy, cz).normalize();
          tmpEast.crossVectors(worldUp, tmpNorm);
          if (tmpEast.lengthSq() < 1e-6) tmpEast.set(1, 0, 0);
          else tmpEast.normalize();
          tmpNorth.crossVectors(tmpNorm, tmpEast).normalize();
          entry.rig.group.quaternion.setFromRotationMatrix(
            tmpBasis.makeBasis(tmpEast, tmpNorth, tmpNorm)
          );

          const isSel = cid === pr.selectedCityId;
          const cityScale = miniScale * (isSel ? 1.15 : 0.85);
          entry.rig.group.scale.setScalar(cityScale);
          entry.rig.plinthRing.visible = isSel;
          entry.rig.portPier.visible = city.isPort;

          const hasSmoke =
            (isSel && pr.selectedCityHasSmoke) ||
            (pr.showPawn3D &&
              pr.isSettledInCity &&
              pr.currentCityId === cid);
          entry.rig.smokeGroup.visible = hasSmoke;
          if (hasSmoke) {
            entry.rig.smokePuffs.forEach((puff, idx) => {
              const phase = (timeMs * 0.00055 + idx * 0.25) % 1.0;
              puff.position.z = 0.017 + phase * 0.022;
              puff.position.x = 0.0065 + Math.sin(phase * 4 + idx) * 0.0025;
              puff.scale.setScalar(0.65 + phase * 0.85);
            });
          }

          entry.rig.group.visible = true;

          const dKm = haversineKm(lp.lat, lp.lng, city.lat, city.lng);
          if (dKm < minVisibleCityDistKm) {
            minVisibleCityDistKm = dKm;
          }
        });

        // 2. Clipped 100 km City Detection Disk (Disk ∩ Country OR Disk ∩ Sea when < 500 km!)
        sr.cityRadiusCache.forEach((rEntry) => {
          rEntry.group.visible = false;
        });

        if (pr.showPawn3D && pr.revealPaths.length === 0) {
          const isBoat = lp.pawnState === "boat";
          const candidateRingIds = new Set<number>(visibleCityIds);
          if (pr.destCityId !== null && pr.meta.cities[pr.destCityId]) {
            candidateRingIds.add(pr.destCityId);
          }
          if (pr.currentCityId !== null && pr.meta.cities[pr.currentCityId]) {
            candidateRingIds.add(pr.currentCityId);
          }

          candidateRingIds.forEach((cid) => {
            const city = pr.meta.cities[cid];
            if (!city) return;
            // In boat mode, non-port inland cities have no sea intersection to dock at
            if (isBoat && !city.isPort) return;

            const dKm = haversineKm(lp.lat, lp.lng, city.lat, city.lng);
            if (dKm >= 500) return;

            const cityK = cityStateAtTick(city, pr.currentTick).k;
            // Clip against the player's authorized kingdom (or city's kingdom if inspecting dest)
            const authK = pr.playerKingdomId || cityK;
            if (!isBoat && cityK !== authK && cid !== pr.destCityId) return;
            const clipK = cid === pr.destCityId && cityK !== authK ? cityK : authK;

            const cacheKey = `${cid}:${pr.currentTick}:${clipK}:${isBoat ? "sea" : "land"}`;
            let rEntry = sr.cityRadiusCache.get(cid);
            if (!rEntry || rEntry.key !== cacheKey) {
              if (rEntry) {
                sr.cityRadiusGroup.remove(rEntry.group);
                rEntry.ring.geometry.dispose();
                rEntry.disc.geometry.dispose();
                rEntry.ringMat.dispose();
                rEntry.discMat.dispose();
              }

              const { ringGeo, discGeo } = buildClippedCityDiskGeometry(
                city,
                100,
                isBoat,
                clipK,
                pr.currentTick,
                pr.slices,
                pr.lands,
                MAP_SURFACE_R
              );

              const ringMat = new THREE.LineBasicMaterial({
                color: 0x8b261d,
                transparent: true,
                opacity: 0.68,
                depthWrite: false,
                depthTest: true,
              });
              const discMat = new THREE.MeshBasicMaterial({
                color: 0x8b261d,
                transparent: true,
                opacity: 0.08,
                side: THREE.DoubleSide,
                depthWrite: false,
                depthTest: true,
              });
              const ring = new THREE.LineSegments(ringGeo, ringMat);
              const disc = new THREE.Mesh(discGeo, discMat);
              ring.renderOrder = 6;
              disc.renderOrder = 6;
              const grp = new THREE.Group();
              grp.add(disc);
              grp.add(ring);
              sr.cityRadiusGroup.add(grp);
              rEntry = { key: cacheKey, group: grp, ring, ringMat, disc, discMat };
              sr.cityRadiusCache.set(cid, rEntry);
            }

            const inside100 = dKm <= 100 && cityK === authK;
            const fade =
              dKm <= 350 ? 1.0 : Math.max(0.15, (500 - dKm) / 150);
            rEntry.ringMat.color.setHex(
              inside100 ? 0x1e5c30 : isBoat ? 0x154566 : 0x8b261d
            );
            rEntry.ringMat.opacity = (inside100 ? 0.9 : 0.65) * fade;
            rEntry.discMat.color.setHex(
              inside100 ? 0x2e6b3e : isBoat ? 0x1e5c84 : 0x8b261d
            );
            rEntry.discMat.opacity = (inside100 ? 0.14 : 0.07) * fade;
            rEntry.group.visible = true;
          });
        }

        // 3. Player 3D Miniature & City Clip-Hiding
        const clipRadiusKm = Math.max(22, Math.min(100, 88 * miniScale));
        const isMovingNow = lp.speedRatio > 0.02;
        const clipsWith3DCity =
          !isMovingNow && minVisibleCityDistKm <= clipRadiusKm;

        const shouldRenderPawn =
          pr.showPawn3D && !pr.selectedCityHasSmoke && !clipsWith3DCity;
        sr.pawnGroup.visible = shouldRenderPawn;
        pawnModelRendered = shouldRenderPawn;

        if (shouldRenderPawn) {
          const [px, py, pz] = latLngToVec3(
            lp.lat,
            lp.lng,
            MINIATURE_SURFACE_R
          );
          pawnPosVec.set(px, py, pz);
          sr.pawnGroup.position.copy(pawnPosVec);

          const pNormal = pawnPosVec.clone().normalize();
          pawnEast.crossVectors(worldUp, pNormal);
          if (pawnEast.lengthSq() < 1e-6) pawnEast.set(1, 0, 0);
          else pawnEast.normalize();
          pawnNorth.crossVectors(pNormal, pawnEast).normalize();

          const effBrg = lp.pawnState === "house" ? 0 : lp.bearingRad;
          const sinB = Math.sin(effBrg);
          const cosB = Math.cos(effBrg);
          const forward = pawnNorth
            .clone()
            .multiplyScalar(cosB)
            .addScaledVector(pawnEast, sinB)
            .normalize();
          const right = new THREE.Vector3()
            .crossVectors(forward, pNormal)
            .normalize();

          sr.pawnGroup.quaternion.setFromRotationMatrix(
            tmpBasis.makeBasis(right, forward, pNormal)
          );
          sr.pawnGroup.scale.setScalar(miniScale);

          sr.stagecoachRig.group.visible = lp.pawnState === "stagecoach";
          sr.boatRig.group.visible = lp.pawnState === "boat";
          sr.houseRig.group.visible = lp.pawnState === "house";

          if (lp.pawnState === "stagecoach" && isMovingNow) {
            wheelAngle -= lp.speedRatio * 0.22;
            for (const w of sr.stagecoachRig.wheels) w.rotation.x = wheelAngle;
          }
          if (lp.pawnState === "boat") {
            sr.boatRig.group.rotation.y = Math.sin(timeMs * 0.003) * 0.07;
            sr.boatRig.pennant.rotation.z =
              Math.PI / 2 + Math.sin(timeMs * 0.01) * 0.2;
          }
          if (lp.pawnState === "house") {
            sr.houseRig.smokePuffs.forEach((puff, idx) => {
              const phase = (timeMs * 0.0006 + idx * 0.33) % 1.0;
              puff.position.z = 0.028 + phase * 0.016;
              puff.scale.setScalar(0.7 + phase * 0.7);
            });
          }
        }

        sr.startPin.scale.setScalar(miniScale * 0.9);
        sr.destPin.scale.setScalar(miniScale * 0.95);

        // 4. 3D Stamped Land Dots & V-Shaped Sea Wake (rendered at renderOrder 7, UNDERNEATH ship/coach!)
        if (pr.liveTrail && pr.liveTrail.length > 0) {
          updateStampedTrail3D(
            "live",
            pr.liveTrail.length,
            lp.lat,
            lp.lng,
            lp.bearingRad,
            lp.speedRatio,
            lp.pawnState === "boat",
            [139, 38, 29],
            timeMs,
            altitude,
            miniScale
          );
        } else if (
          pr.isReplayPlaying &&
          pr.revealPaths &&
          pr.revealPaths.length > 0
        ) {
          const rp = pr.revealPaths[0];
          updateStampedTrail3D(
            `replay:${rp.id}:${pr.replayRunSeq ?? 0}`,
            0,
            lp.lat,
            lp.lng,
            lp.bearingRad,
            lp.speedRatio,
            lp.pawnState === "boat",
            hexToRgbTuple(rp.color),
            timeMs,
            altitude,
            miniScale
          );
        } else if (activeTrailKey !== null) {
          resetStampedTrail();
        }
      }

      renderer.render(scene, camera);

      // =========================================================================
      // RETINA 2D OVERLAY:
      //   - 2D Comparison Stippled Trails in Reveal Ledger
      //   - Zoom-Scaled Country & City Typography
      //   - Floating White Fading Chronicle Events Rising From Player During Replay!
      // =========================================================================
      const ovCanvas = overlayCanvasRef.current;
      if (ovCanvas && container) {
        const screenW = container.clientWidth || window.innerWidth;
        const screenH = container.clientHeight || window.innerHeight;
        const curDpr = ovCanvas.width / Math.max(1, screenW);
        const octx2 = ovCanvas.getContext("2d");

        if (octx2) {
          octx2.setTransform(curDpr, 0, 0, curDpr, 0, 0);
          octx2.clearRect(0, 0, screenW, screenH);

          // A. Static comparison view of all routes in 2D dots (Reveal Ledger)
          if (
            !pr.isReplayPlaying &&
            pr.revealPaths &&
            pr.revealPaths.length > 0 &&
            !(pr.liveTrail && pr.liveTrail.length > 0)
          ) {
            for (const rp of pr.revealPaths) {
              const isSelected = pr.selectedPathId === rp.id;
              const isEmph =
                isSelected ||
                (pr.selectedPathId === null && Boolean(rp.isBest));
              const opacity =
                pr.selectedPathId === null || isSelected ? 0.88 : 0.34;
              drawStaticComparisonDots2D(
                octx2,
                rp.points,
                hexToRgbTuple(rp.color),
                isEmph,
                opacity,
                altitude,
                screenW,
                screenH
              );
            }
          }

          const pxPerDeg = screenH / Math.max(2.5, altitude * 72);
          const placedLabelBoxes: [number, number, number, number][] = [];

          // B. Country Names
          const bestPerKingdom = new Map<
            string,
            {
              kingdomId: string;
              name: string;
              x: number;
              y: number;
              areaDeg2: number;
              isSelected: boolean;
            }
          >();

          for (let i = 0; i < pr.slices.length; i++) {
            const s = pr.slices[i];
            if (pr.currentTick < s.startTick || pr.currentTick > s.endTick) {
              continue;
            }
            const isSelectedCountry =
              pr.countryVisibilityMode === "single_country_selected" &&
              s.kingdomId === pr.selectedKingdomId;

            for (let pIdx = 0; pIdx < s.rings.length; pIdx++) {
              if (
                !isSlicePolyVisible(
                  s,
                  pIdx,
                  pr.currentTick,
                  pr.countryVisibilityMode,
                  pr.playerKingdomId,
                  pr.allowedEnclaveSlicePolys
                )
              ) {
                continue;
              }
              const pMeta = s.polyMeta?.[pIdx];
              const pArea = pMeta ? pMeta.areaDeg2 : s.areaDeg2;
              const pLabel = pMeta ? pMeta.labelPt : s.labelPt;
              const prevBest = bestPerKingdom.get(s.kingdomId);
              if (!prevBest || pArea > prevBest.areaDeg2) {
                const scr = projectLatLngToScreen(
                  pLabel[1],
                  pLabel[0],
                  1.001,
                  screenW,
                  screenH
                );
                if (scr.visible) {
                  bestPerKingdom.set(s.kingdomId, {
                    kingdomId: s.kingdomId,
                    name: getKingdomDisplayName(
                      s.kingdomId,
                      pr.currentTick,
                      pr.meta.kingdoms[s.kingdomId]?.name || s.territoryName
                    ),
                    x: scr.x,
                    y: scr.y,
                    areaDeg2: pArea,
                    isSelected: isSelectedCountry,
                  });
                }
              }
            }
          }

          const countryLabels = Array.from(bestPerKingdom.values()).sort(
            (a, b) => b.areaDeg2 - a.areaDeg2
          );
          octx2.textAlign = "center";
          octx2.textBaseline = "middle";

          for (const cl of countryLabels) {
            const approxSpanDeg = Math.sqrt(Math.max(0.15, cl.areaDeg2));
            const apparentPx = approxSpanDeg * pxPerDeg;
            if (apparentPx < 38 && !cl.isSelected) continue;

            const fontSize = Math.round(
              Math.max(10, Math.min(22, apparentPx * 0.13))
            );
            octx2.font = `600 ${fontSize}px "Cormorant Garamond", Georgia, serif`;
            const txt = cl.name.toUpperCase();
            const tw = octx2.measureText(txt).width;
            const box: [number, number, number, number] = [
              cl.x - tw * 0.5 - 4,
              cl.y - fontSize * 0.6,
              cl.x + tw * 0.5 + 4,
              cl.y + fontSize * 0.6,
            ];
            if (
              !cl.isSelected &&
              placedLabelBoxes.some(
                (b) =>
                  box[0] < b[2] &&
                  box[2] > b[0] &&
                  box[1] < b[3] &&
                  box[3] > b[1]
              )
            ) {
              continue;
            }
            placedLabelBoxes.push(box);

            octx2.strokeStyle = "rgba(246, 238, 217, 0.85)";
            octx2.lineWidth = 3.0;
            octx2.strokeText(txt, cl.x, cl.y);
            octx2.fillStyle = cl.isSelected
              ? "#7a1911"
              : "rgba(38, 25, 14, 0.86)";
            octx2.fillText(txt, cl.x, cl.y);
          }

          // C. 3D Cities Screen Hit Targets & Labels
          const cityHitTargets: { city: HistoricalCity; x: number; y: number }[] =
            [];
          octx2.textAlign = "left";
          octx2.textBaseline = "middle";

          const visibleCities: HistoricalCity[] = [];
          if (
            pr.selectedCityId !== null &&
            pr.meta.cities[pr.selectedCityId]
          ) {
            visibleCities.push(pr.meta.cities[pr.selectedCityId]);
          }
          pr.highlightedCityIds.forEach((cid) => {
            if (cid !== pr.selectedCityId && pr.meta.cities[cid]) {
              visibleCities.push(pr.meta.cities[cid]);
            }
          });
          visibleCities.sort((a, b) => a.rank - b.rank);

          const cityFontPx =
            altitude < 0.16 ? 14.5 : altitude < 0.45 ? 12.5 : 11;

          for (const city of visibleCities) {
            const scr = projectLatLngToScreen(
              city.lat,
              city.lng,
              1.0012,
              screenW,
              screenH
            );
            if (!scr.visible) continue;
            cityHitTargets.push({ city, x: scr.x, y: scr.y });

            const isSelCity = city.id === pr.selectedCityId;
            octx2.font = isSelCity
              ? `700 ${cityFontPx + 2}px "Cormorant Garamond", Georgia, serif`
              : `600 ${cityFontPx}px "Crimson Pro", Georgia, serif`;
            const tw = octx2.measureText(city.name).width;
            const lx = scr.x + (isSelCity ? 12 : 9);
            const ly = scr.y + 1;
            const cBox: [number, number, number, number] = [
              lx - 2,
              ly - cityFontPx * 0.55,
              lx + tw + 2,
              ly + cityFontPx * 0.55,
            ];

            const collides =
              !isSelCity &&
              city.id !== pr.currentCityId &&
              placedLabelBoxes.some(
                (b) =>
                  cBox[0] < b[2] &&
                  cBox[2] > b[0] &&
                  cBox[1] < b[3] &&
                  cBox[3] > b[1]
              );

            if (!collides) {
              placedLabelBoxes.push(cBox);
              octx2.strokeStyle = "rgba(246, 238, 217, 0.92)";
              octx2.lineWidth = 3.0;
              octx2.strokeText(city.name, lx, ly);
              octx2.fillStyle = isSelCity ? "#8b261d" : "#140e08";
              octx2.fillText(city.name, lx, ly);
            }
          }

          screenCityTargetsRef.current = cityHitTargets;

          // D. Floating White Fading Chronicle Events Rising From Where the Player Is!
          if (pr.floatingEvents && pr.floatingEvents.length > 0) {
            octx2.textAlign = "center";
            octx2.textBaseline = "middle";
            octx2.font = `700 15px "Cormorant Garamond", Georgia, serif`;

            for (let i = 0; i < pr.floatingEvents.length; i++) {
              const ev = pr.floatingEvents[i];
              const dur = ev.durationMs ?? 3800;
              const age = (timeMs - ev.spawnedAtMs) / dur;
              if (age < 0 || age >= 1) continue;

              const scr = projectLatLngToScreen(
                ev.lat,
                ev.lng,
                1.0025,
                screenW,
                screenH
              );
              if (!scr.visible) continue;

              const risePx = 22 + age * 54;
              const alpha =
                age < 0.12
                  ? age / 0.12
                  : Math.pow(Math.max(0, 1 - (age - 0.12) / 0.88), 1.15);

              const drawX = Math.max(
                130,
                Math.min(screenW - 130, scr.x)
              );
              const drawY = Math.max(24, scr.y - risePx);

              octx2.save();
              octx2.shadowColor = `rgba(12, 18, 26, ${(alpha * 0.92).toFixed(3)})`;
              octx2.shadowBlur = 6;
              octx2.strokeStyle = `rgba(14, 22, 32, ${(alpha * 0.94).toFixed(3)})`;
              octx2.lineWidth = 3.6;
              octx2.strokeText(ev.text, drawX, drawY);
              octx2.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
              octx2.fillText(ev.text, drawX, drawY);
              octx2.restore();
            }
          }

          // E. Project Reveal Polylines for Screen Hit-Testing
          if (
            !pr.isReplayPlaying &&
            pr.revealPaths &&
            pr.revealPaths.length > 0
          ) {
            const polyScreen: {
              id: string;
              label: string;
              pts: [number, number][];
            }[] = [];
            for (const rp of pr.revealPaths) {
              const sPts: [number, number][] = [];
              const step = Math.max(1, Math.floor(rp.points.length / 90));
              for (let i = 0; i < rp.points.length; i += step) {
                const p = rp.points[i];
                const ps = projectLatLngToScreen(
                  p.lat,
                  p.lng,
                  MAP_SURFACE_R,
                  screenW,
                  screenH
                );
                if (ps.visible) sPts.push([ps.x, ps.y]);
              }
              const lastP = rp.points[rp.points.length - 1];
              if (lastP) {
                const ps = projectLatLngToScreen(
                  lastP.lat,
                  lastP.lng,
                  MAP_SURFACE_R,
                  screenW,
                  screenH
                );
                if (ps.visible) sPts.push([ps.x, ps.y]);
              }
              if (sPts.length >= 2) {
                polyScreen.push({ id: rp.id, label: rp.label, pts: sPts });
              }
            }
            screenRevealPolylinesRef.current = polyScreen;
          } else {
            screenRevealPolylinesRef.current = [];
          }

          // F. Project Player & Radial Menu Screen Anchor
          const pawnScr = projectLatLngToScreen(
            lp.lat,
            lp.lng,
            1.002,
            screenW,
            screenH
          );
          screenPawnPosRef.current = {
            ...pawnScr,
            modelRendered: pawnModelRendered,
          };

          if (radialDivRef.current) {
            const anchor = pr.radialAnchorLatLng || {
              lat: lp.lat,
              lng: lp.lng,
            };
            const aScr = projectLatLngToScreen(
              anchor.lat,
              anchor.lng,
              1.0025,
              screenW,
              screenH
            );
            if (aScr.visible) {
              radialDivRef.current.style.opacity = "1";
              radialDivRef.current.style.pointerEvents = "auto";
              radialDivRef.current.style.transform = `translate3d(${Math.round(aScr.x)}px, ${Math.round(aScr.y)}px, 0)`;
            } else {
              radialDivRef.current.style.opacity = "0";
              radialDivRef.current.style.pointerEvents = "none";
            }
          }
        }
      }
    };
    animId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(animId);
      dom.removeEventListener("pointerdown", onPointerDown);
      dom.removeEventListener("pointerleave", onPointerLeave);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      dom.removeEventListener("wheel", onWheel);
      window.removeEventListener("resize", onResize);
      trailGeo.dispose();
      trailMat.dispose();
      renderer.dispose();
    };
  }, [meta, slices, lands, foamPolys, rippleLines, livePawnRef]);

  useEffect(() => {
    if (!zoomSignal || zoomSignal.seq === 0) return;
    const curAlt = Math.max(0.02, camSphericalRef.current.targetDist - 1.0);
    const factor = zoomSignal.delta < 0 ? 0.68 : 1.45;
    camSphericalRef.current.targetDist =
      1.0 + Math.max(0.022, Math.min(2.2, curAlt * factor));
  }, [zoomSignal]);

  useEffect(() => {
    if (!cameraFrameSignal || cameraFrameSignal.seq === 0) return;
    camSphericalRef.current.targetLat = cameraFrameSignal.lat;
    camSphericalRef.current.targetLng = cameraFrameSignal.lng;
    if (cameraFrameSignal.dist !== undefined) {
      camSphericalRef.current.targetDist = Math.max(
        1.022,
        Math.min(3.2, cameraFrameSignal.dist)
      );
    }
  }, [cameraFrameSignal]);

  // Update Physical Land Visibility & Lazily Build/Toggle Unified R = 1.0000 Country Meshes + Inland Borders
  useEffect(() => {
    const sr = sceneRefs.current;
    if (!sr) return;

    for (const entry of sr.landEntries) {
      const vis =
        currentTick >= entry.lp.startTick && currentTick <= entry.lp.endTick;
      entry.mesh.visible = vis;
      entry.coastLine.visible = vis;
    }

    const nextActiveIds = new Set<number>();
    for (let i = 0; i < slices.length; i++) {
      const s = slices[i];
      if (currentTick < s.startTick || currentTick > s.endTick) continue;
      nextActiveIds.add(s.id);

      let cached = sr.sliceCache.get(s.id);
      if (!cached) {
        const kMeta = meta.kingdoms[s.kingdomId];
        const { normalHex, selectedHex } = toAntiqueCountryColors(
          getCountryColor(s.kingdomId, kMeta?.color)
        );
        const polyMeshes: THREE.Mesh[] = [];
        const polyMats: THREE.MeshStandardMaterial[] = [];
        const borderLines: THREE.LineSegments[] = [];
        const borderMats: THREE.LineBasicMaterial[] = [];

        for (let pIdx = 0; pIdx < s.rings.length; pIdx++) {
          const pGeo = buildSphericalPolygonGeometry(
            [s.rings[pIdx]],
            MAP_SURFACE_R,
            1.6
          );
          const pMat = new THREE.MeshStandardMaterial({
            color: normalHex,
            roughness: 1.0,
            metalness: 0.0,
            dithering: true,
            depthWrite: false,
            depthTest: true,
          });
          const pMesh = new THREE.Mesh(pGeo, pMat);
          pMesh.renderOrder = 3;
          sr.countriesGroup.add(pMesh);
          polyMeshes.push(pMesh);
          polyMats.push(pMat);

          const inlandLines = s.polyMeta?.[pIdx]?.internalBorders;
          const bGeo =
            inlandLines !== undefined
              ? buildSphericalPolylineGeometry(inlandLines, MAP_SURFACE_R)
              : buildSphericalLineGeometry([s.rings[pIdx]], MAP_SURFACE_R);

          const bMat = new THREE.LineBasicMaterial({
            color: 0x3b2414,
            transparent: true,
            opacity: 0.8,
            depthWrite: false,
            depthTest: true,
          });
          const bLine = new THREE.LineSegments(bGeo, bMat);
          bLine.renderOrder = 4;
          sr.countriesGroup.add(bLine);
          borderLines.push(bLine);
          borderMats.push(bMat);
        }

        cached = {
          slice: s,
          polyMeshes,
          polyMats,
          borderLines,
          borderMats,
          normalHex,
          selectedHex,
        };
        sr.sliceCache.set(s.id, cached);
      }

      const isSelectedK =
        countryVisibilityMode === "single_country_selected" &&
        s.kingdomId === selectedKingdomId;
      const isPlayerK = s.kingdomId === playerKingdomId;

      for (let pIdx = 0; pIdx < cached.polyMeshes.length; pIdx++) {
        const vis = isSlicePolyVisible(
          s,
          pIdx,
          currentTick,
          countryVisibilityMode,
          playerKingdomId,
          allowedEnclaveSlicePolys
        );
        cached.polyMeshes[pIdx].visible = vis;
        cached.borderLines[pIdx].visible = vis;

        if (vis) {
          cached.polyMats[pIdx].color.setHex(
            isSelectedK ? cached.selectedHex : cached.normalHex
          );
          cached.borderMats[pIdx].color.setHex(
            isSelectedK || isPlayerK ? 0x8b261d : 0x3b2414
          );
          cached.borderMats[pIdx].opacity =
            isSelectedK || isPlayerK ? 0.95 : 0.74;
        }
      }
    }

    sr.activeRenderedSlices.forEach((oldId) => {
      if (!nextActiveIds.has(oldId)) {
        const oldCached = sr.sliceCache.get(oldId);
        if (oldCached) {
          for (const m of oldCached.polyMeshes) m.visible = false;
          for (const b of oldCached.borderLines) b.visible = false;
        }
      }
    });
    sr.activeRenderedSlices = nextActiveIds;
  }, [
    meta,
    slices,
    lands,
    currentTick,
    countryVisibilityMode,
    selectedKingdomId,
    playerKingdomId,
    allowedEnclaveSlicePolys,
  ]);

  // Update Start & Destination 3D Wax Pins
  useEffect(() => {
    const sr = sceneRefs.current;
    if (!sr) return;

    if (showStartPin && startCityId !== null && meta.cities[startCityId]) {
      const c = meta.cities[startCityId];
      const [x, y, z] = latLngToVec3(c.lat, c.lng, MINIATURE_SURFACE_R);
      sr.startPin.position.set(x, y, z);
      sr.startPin.lookAt(x * 2, y * 2, z * 2);
      sr.startPin.visible = true;
    } else {
      sr.startPin.visible = false;
    }

    if (destCityId !== null && meta.cities[destCityId]) {
      const c = meta.cities[destCityId];
      const [x, y, z] = latLngToVec3(c.lat, c.lng, MINIATURE_SURFACE_R);
      sr.destPin.position.set(x, y, z);
      sr.destPin.lookAt(x * 2, y * 2, z * 2);
      sr.destPin.visible = true;
    } else {
      sr.destPin.visible = false;
    }
  }, [meta, startCityId, showStartPin, destCityId]);

  return (
    <div id="globe-viewport" className="absolute inset-0 w-full h-full">
      <div
        id="globe-frame-border"
        className="pointer-events-none fixed inset-2 z-10 border-2 border-[#6e5638]/65 shadow-[inset_0_0_0_3px_rgba(246,238,217,0.6),inset_0_0_0_4px_rgba(110,86,56,0.45)]"
      />
      <div
        id="globe-webgl-container"
        ref={webglContainerRef}
        className="absolute inset-0 w-full h-full cursor-grab active:cursor-grabbing touch-none"
      />
      <canvas
        id="globe-overlay-canvas"
        ref={overlayCanvasRef}
        className="pointer-events-none absolute inset-0 w-full h-full z-10"
      />
      <div
        id="globe-hover-tooltip"
        ref={tooltipDivRef}
        className="pointer-events-none fixed top-0 left-0 z-50 atlas-paper-subtle px-2.5 py-1 text-xs font-serif-atlas font-semibold text-[#23170e] border border-[#6e5638] shadow-md whitespace-nowrap transition-opacity duration-75"
        style={{ opacity: 0 }}
      />
      {radialMenuContent && (
        <div
          id="globe-radial-anchor"
          ref={radialDivRef}
          className="fixed top-0 left-0 z-20 transition-opacity duration-75"
          style={{ opacity: 0, pointerEvents: "none" }}
        >
          {radialMenuContent}
        </div>
      )}
    </div>
  );
}
