"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Compass,
  Crosshair,
  Home,
  Pause,
  Play,
  RotateCcw,
  Ship,
  SkipForward,
  Trophy,
  User,
} from "lucide-react";
import { SettleEventCandidate } from "@/lib/worldModel";

export interface HelmVector {
  dx: number;
  dy: number;
  active: boolean;
  /** Quantized to 180 distinct headings (0..358 degrees in 2-degree increments) */
  headingDeg: number;
  bearingRad: number;
  thrust: number;
}

export type ControllerPlayerMode = "wander" | "sail" | "settle";
export type ReplayPlaybackState = "idle" | "playing" | "paused";

export interface RevealSlotInfo {
  name: string;
  points: number | null;
}

interface RingSegmentSpec {
  id: string;
  label: string;
  subLabel?: string;
  pointsText?: string;
  pointsId?: string;
  title: string;
  startDeg: number;
  endDeg: number;
  orientation: "vertical" | "horizontal";
  active?: boolean;
  activeFill?: string;
  disabled?: boolean;
  icon: React.ReactNode;
  onClick: () => void;
}

interface MainControllerProps {
  variant: "playing" | "reveal";

  // Flanking action wings (anchored symmetrically around the centered controller)
  leftSlot?: React.ReactNode;
  rightSlot?: React.ReactNode;

  // Playing mode props
  playerMode?: ControllerPlayerMode;
  canWander?: boolean;
  canSail?: boolean;
  canSettle?: boolean;
  controlsDisabled?: boolean;
  wanderPoints?: number;
  sailPoints?: number;
  settlePoints?: number;
  totalPoints?: number;
  nextSettleEvent?: SettleEventCandidate | null;
  isHoveringSettle?: boolean;
  polityName?: string;
  onVectorChange?: (vec: HelmVector) => void;
  onSelectWander?: () => void;
  onSelectSail?: () => void;
  onSelectSettle?: () => void;
  onRecenter?: () => void;
  onHoverSettleChange?: (hovering: boolean) => void;
  onConfirmSettle?: () => void;

  // Reveal mode props
  replayState?: ReplayPlaybackState;
  isOptimalIntroPlaying?: boolean;
  selectedRunLabel?: string;
  isBestSelected?: boolean;
  isYoursSelected?: boolean;
  hasOwnSubmission?: boolean;
  canCycleRuns?: boolean;
  bestSlot?: RevealSlotInfo;
  nextSlot?: RevealSlotInfo;
  yoursSlot?: RevealSlotInfo;
  prevSlot?: RevealSlotInfo;
  onSkipOptimalIntro?: () => void;
  onReplayToggle?: () => void;
  onReplayPrev?: () => void;
  onReplayNext?: () => void;
  onReplayBest?: () => void;
  onReplayYours?: () => void;
}

const NUM_HEADINGS = 180;
const STEP_DEG = 360 / NUM_HEADINGS;

function quantizeHeading180(deg: number): number {
  const wrapped = ((deg % 360) + 360) % 360;
  const idx = Math.round(wrapped / STEP_DEG) % NUM_HEADINGS;
  return idx * STEP_DEG;
}

function polarToXY(
  cx: number,
  cy: number,
  r: number,
  deg: number
): [number, number] {
  const rad = (deg * Math.PI) / 180;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

/** Exact SVG annular wedge path from `startDeg` to `endDeg` (0 deg = 3 o'clock, clockwise) */
function annularSectorPath(
  cx: number,
  cy: number,
  rInner: number,
  rOuter: number,
  startDeg: number,
  endDeg: number
): string {
  const [ox1, oy1] = polarToXY(cx, cy, rOuter, startDeg);
  const [ox2, oy2] = polarToXY(cx, cy, rOuter, endDeg);
  const [ix2, iy2] = polarToXY(cx, cy, rInner, endDeg);
  const [ix1, iy1] = polarToXY(cx, cy, rInner, startDeg);
  const largeArc = endDeg - startDeg > 180 ? 1 : 0;
  return [
    `M ${ox1.toFixed(2)} ${oy1.toFixed(2)}`,
    `A ${rOuter} ${rOuter} 0 ${largeArc} 1 ${ox2.toFixed(2)} ${oy2.toFixed(2)}`,
    `L ${ix2.toFixed(2)} ${iy2.toFixed(2)}`,
    `A ${rInner} ${rInner} 0 ${largeArc} 0 ${ix1.toFixed(2)} ${iy1.toFixed(2)}`,
    "Z",
  ].join(" ");
}

function formatPts(pts: number | null | undefined): string {
  if (pts === null || pts === undefined || !Number.isFinite(pts)) return "—";
  return `${Math.round(pts).toLocaleString()} pts`;
}

/**
 * Embedded 180-Heading Interactive Brass Compass Helm (fits cleanly inside the circular central socket!)
 */
function CompassCore({
  disabled,
  onVectorChange,
}: {
  disabled: boolean;
  onVectorChange: (vec: HelmVector) => void;
}) {
  const baseRef = useRef<HTMLDivElement | null>(null);
  const knobRef = useRef<HTMLDivElement | null>(null);
  const needleRef = useRef<HTMLDivElement | null>(null);
  const readoutRef = useRef<HTMLSpanElement | null>(null);

  const [isPointerDragging, setIsPointerDragging] = useState(false);

  const stateRef = useRef({
    rawHeadingDeg: 0,
    snappedHeadingDeg: 0,
    targetThrust: 0,
    smoothThrust: 0,
    pointerActive: false,
    keys: new Set<string>(),
  });

  const onVecRef = useRef(onVectorChange);
  onVecRef.current = onVectorChange;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  const maxRadius = 38;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      const k = e.key.toLowerCase();
      if (
        k === "arrowleft" ||
        k === "arrowright" ||
        k === "arrowup" ||
        k === "arrowdown" ||
        k === "a" ||
        k === "d" ||
        k === "w" ||
        k === "s"
      ) {
        e.preventDefault();
        const st = stateRef.current;
        if (!st.keys.has(k)) {
          if (k === "arrowleft" || k === "a") {
            st.rawHeadingDeg =
              (((st.rawHeadingDeg - STEP_DEG) % 360) + 360) % 360;
            st.snappedHeadingDeg = quantizeHeading180(st.rawHeadingDeg);
          } else if (k === "arrowright" || k === "d") {
            st.rawHeadingDeg = (st.rawHeadingDeg + STEP_DEG) % 360;
            st.snappedHeadingDeg = quantizeHeading180(st.rawHeadingDeg);
          }
        }
        st.keys.add(k);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      stateRef.current.keys.delete(e.key.toLowerCase());
    };

    const onBlur = () => {
      stateRef.current.keys.clear();
      stateRef.current.pointerActive = false;
      stateRef.current.targetThrust = 0;
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  useEffect(() => {
    let raf = 0;
    let lastMs = performance.now();

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0.001, (now - lastMs) / 1000));
      lastMs = now;

      const st = stateRef.current;
      if (disabledRef.current) {
        st.targetThrust = 0;
        st.smoothThrust = 0;
      } else if (!st.pointerActive) {
        const turnLeft = st.keys.has("arrowleft") || st.keys.has("a");
        const turnRight = st.keys.has("arrowright") || st.keys.has("d");
        const pushUp = st.keys.has("arrowup") || st.keys.has("w");

        const turnSpeedDegPerSec = 148;
        if (turnLeft && !turnRight) {
          st.rawHeadingDeg =
            (((st.rawHeadingDeg - turnSpeedDegPerSec * dt) % 360) + 360) % 360;
          st.snappedHeadingDeg = quantizeHeading180(st.rawHeadingDeg);
        } else if (turnRight && !turnLeft) {
          st.rawHeadingDeg = (st.rawHeadingDeg + turnSpeedDegPerSec * dt) % 360;
          st.snappedHeadingDeg = quantizeHeading180(st.rawHeadingDeg);
        }

        st.targetThrust = pushUp ? 1.0 : 0.0;
      }

      const blend = 1 - Math.exp(-dt * 15);
      st.smoothThrust += (st.targetThrust - st.smoothThrust) * blend;
      if (st.smoothThrust < 0.01 && st.targetThrust === 0) {
        st.smoothThrust = 0;
      }

      const bearingRad = (st.snappedHeadingDeg * Math.PI) / 180;
      const sinB = Math.sin(bearingRad);
      const cosB = Math.cos(bearingRad);
      const kx = sinB * st.smoothThrust * maxRadius;
      const ky = -cosB * st.smoothThrust * maxRadius;

      if (knobRef.current) {
        knobRef.current.style.transform = `translate3d(${kx.toFixed(1)}px, ${ky.toFixed(1)}px, 0)`;
      }
      if (needleRef.current) {
        needleRef.current.style.transform = `rotate(${st.snappedHeadingDeg.toFixed(1)}deg)`;
      }
      if (readoutRef.current) {
        readoutRef.current.textContent = `${String(Math.round(st.snappedHeadingDeg)).padStart(3, "0")}°`;
      }

      onVecRef.current({
        dx: sinB * st.smoothThrust,
        dy: -cosB * st.smoothThrust,
        active: !disabledRef.current && st.smoothThrust > 0.02,
        headingDeg: st.snappedHeadingDeg,
        bearingRad,
        thrust: disabledRef.current ? 0 : st.smoothThrust,
      });
    };

    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      onVecRef.current({
        dx: 0,
        dy: 0,
        active: false,
        headingDeg: 0,
        bearingRad: 0,
        thrust: 0,
      });
    };
  }, []);

  const updateFromPointer = (clientX: number, clientY: number) => {
    if (disabledRef.current || !baseRef.current) return;
    const rect = baseRef.current.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);

    const st = stateRef.current;
    if (dist > 3) {
      const deg = (Math.atan2(dx, -dy) * 180) / Math.PI;
      st.rawHeadingDeg = ((deg % 360) + 360) % 360;
      st.snappedHeadingDeg = quantizeHeading180(st.rawHeadingDeg);
    }
    st.targetThrust = Math.min(1, dist / maxRadius);
  };

  const releasePointer = () => {
    stateRef.current.pointerActive = false;
    stateRef.current.targetThrust = 0;
    setIsPointerDragging(false);
  };

  return (
    <div
      id="compass-helm-dial"
      ref={baseRef}
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        setIsPointerDragging(true);
        stateRef.current.pointerActive = true;
        updateFromPointer(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        if (!stateRef.current.pointerActive) return;
        updateFromPointer(e.clientX, e.clientY);
      }}
      onPointerUp={releasePointer}
      onPointerCancel={releasePointer}
      className={`relative w-[120px] h-[120px] rounded-full bg-[#efe2c4] border-2 border-[#59432a] shadow-[inset_0_2px_8px_rgba(35,23,14,0.24)] flex items-center justify-center touch-none ${
        disabled
          ? "opacity-60 cursor-not-allowed"
          : isPointerDragging
            ? "cursor-grabbing"
            : "cursor-grab"
      }`}
      title="Drag helm in 180 headings, or use Arrow Keys / WASD"
    >
      <svg
        id="compass-helm-graduation-ring"
        viewBox="0 0 100 100"
        className="absolute inset-0 w-full h-full pointer-events-none"
      >
        <circle
          cx="50"
          cy="50"
          r="46.5"
          fill="none"
          stroke="rgba(89,67,42,0.45)"
          strokeWidth="0.7"
        />
        <circle
          cx="50"
          cy="50"
          r="25"
          fill="none"
          stroke="rgba(89,67,42,0.25)"
          strokeDasharray="2 2"
          strokeWidth="0.6"
        />
        {Array.from({ length: 36 }).map((_, i) => {
          const ang = (i * 10 * Math.PI) / 180;
          const isCard = i % 9 === 0;
          const r1 = isCard ? 42 : i % 3 === 0 ? 42.5 : 44;
          const r2 = 46.5;
          return (
            <line
              key={i}
              x1={50 + Math.sin(ang) * r1}
              y1={50 - Math.cos(ang) * r1}
              x2={50 + Math.sin(ang) * r2}
              y2={50 - Math.cos(ang) * r2}
              stroke={isCard ? "#8b261d" : "rgba(89,67,42,0.55)"}
              strokeWidth={isCard ? 1.5 : 0.7}
            />
          );
        })}
      </svg>

      <span className="pointer-events-none absolute top-[12px] text-[8.5px] leading-none font-serif-atlas font-bold text-[#8b261d]">
        N
      </span>
      <span className="pointer-events-none absolute bottom-[11px] text-[8px] leading-none font-serif-atlas font-bold text-[#59432a]">
        S
      </span>
      <span className="pointer-events-none absolute left-[12px] text-[8px] leading-none font-serif-atlas font-bold text-[#59432a]">
        W
      </span>
      <span className="pointer-events-none absolute right-[12px] text-[8px] leading-none font-serif-atlas font-bold text-[#59432a]">
        E
      </span>

      <div
        id="compass-helm-needle"
        ref={needleRef}
        className="pointer-events-none absolute inset-0 flex items-center justify-center"
      >
        <svg viewBox="0 0 100 100" className="w-full h-full">
          <polygon points="50,20 53.5,50 46.5,50" fill="#8b261d" opacity="0.92" />
          <polygon points="50,79 52.5,50 47.5,50" fill="#59432a" opacity="0.38" />
        </svg>
      </div>

      <div
        id="compass-helm-knob"
        ref={knobRef}
        className="pointer-events-none w-7 h-7 rounded-full bg-[#8b261d] border-2 border-[#f6eed9] shadow-[0_2px_6px_rgba(35,23,14,0.45)] flex items-center justify-center"
      >
        <div className="w-2 h-2 rounded-full bg-[#e8d9b5]" />
      </div>

      <span
        id="compass-helm-heading-readout"
        ref={readoutRef}
        className="pointer-events-none absolute bottom-[24px] font-mono text-[7.5px] leading-none font-bold text-[#23170e]/80 bg-[#f6eed9]/85 px-1 py-[1px] rounded"
      >
        000°
      </span>
    </div>
  );
}

/**
 * Unified Bottom-Center Circular Controller:
 * - Outer brass/parchment ring is ALWAYS split into 4 quadrants:
 *     - Playing: Sail (top) / Settle (right) / Recenter (bottom) / Wander (left),
 *       each displaying its live points spent (Recenter displays total run points).
 *     - Reveal: Best (top) / Next (right) / Yours (bottom) / Prev (left),
 *       each dynamically displaying the target player's name and score.
 * - Center circular medallion:
 *     - Playing (Wander / Sail): 180-Heading Compass Helm
 *     - Playing (Settle): Circular Next-Event Medallion (Hover = preview, Click = commit)
 *     - Reveal (initial optimal playback): Circular SKIP button
 *     - Reveal (post-intro): Circular Play / Pause / Replay button
 */
export default function MainController({
  variant,
  leftSlot,
  rightSlot,
  playerMode = "wander",
  canWander = true,
  canSail = false,
  canSettle = true,
  controlsDisabled = false,
  wanderPoints = 0,
  sailPoints = 0,
  settlePoints = 0,
  totalPoints = 0,
  nextSettleEvent = null,
  isHoveringSettle = false,
  polityName = "",
  onVectorChange,
  onSelectWander,
  onSelectSail,
  onSelectSettle,
  onRecenter,
  onHoverSettleChange,
  onConfirmSettle,
  replayState = "idle",
  isOptimalIntroPlaying = false,
  selectedRunLabel = "Optimal",
  isBestSelected = true,
  isYoursSelected = false,
  hasOwnSubmission = false,
  canCycleRuns = true,
  bestSlot,
  nextSlot,
  yoursSlot,
  prevSlot,
  onSkipOptimalIntro,
  onReplayToggle,
  onReplayPrev,
  onReplayNext,
  onReplayBest,
  onReplayYours,
}: MainControllerProps) {
  const [hoveredWedgeId, setHoveredWedgeId] = useState<string | null>(null);

  const SIZE = 268;
  const CX = SIZE / 2;
  const CY = SIZE / 2;
  const R_OUTER = 130;
  const R_INNER = 64;
  const R_LABEL = 95;

  const segments: RingSegmentSpec[] =
    variant === "reveal"
      ? [
          {
            id: "controller-replay-best-button",
            label: "Best",
            subLabel: bestSlot?.name || "Optimal",
            pointsText: formatPts(bestSlot?.points),
            pointsId: "controller-replay-best-score",
            title: bestSlot
              ? `Select Best: ${bestSlot.name} (${formatPts(bestSlot.points)})`
              : "Select Optimal Historical Route",
            startDeg: -135,
            endDeg: -45,
            orientation: "vertical",
            active: isBestSelected,
            activeFill: "#8b261d",
            icon: <Trophy className="w-3 h-3 shrink-0" />,
            onClick: () => onReplayBest?.(),
          },
          {
            id: "controller-replay-next-button",
            label: "Next",
            subLabel: nextSlot?.name || "—",
            pointsText: formatPts(nextSlot?.points),
            pointsId: "controller-replay-next-score",
            title: nextSlot
              ? `Next route: ${nextSlot.name} (${formatPts(nextSlot.points)})`
              : "Cycle to next traveler's run",
            startDeg: -45,
            endDeg: 45,
            orientation: "horizontal",
            disabled: !canCycleRuns,
            icon: <ChevronRight className="w-3.5 h-3.5 shrink-0" />,
            onClick: () => onReplayNext?.(),
          },
          {
            id: "controller-replay-yours-button",
            label: "Yours",
            subLabel: yoursSlot?.name || "You",
            pointsText: hasOwnSubmission ? formatPts(yoursSlot?.points) : "—",
            pointsId: "controller-replay-yours-score",
            title:
              hasOwnSubmission && yoursSlot
                ? `Select your run: ${yoursSlot.name} (${formatPts(yoursSlot.points)})`
                : "No submission recorded for this round",
            startDeg: 45,
            endDeg: 135,
            orientation: "vertical",
            active: isYoursSelected,
            activeFill: "#1f4b66",
            disabled: !hasOwnSubmission,
            icon: <User className="w-3 h-3 shrink-0" />,
            onClick: () => onReplayYours?.(),
          },
          {
            id: "controller-replay-prev-button",
            label: "Prev",
            subLabel: prevSlot?.name || "—",
            pointsText: formatPts(prevSlot?.points),
            pointsId: "controller-replay-prev-score",
            title: prevSlot
              ? `Previous route: ${prevSlot.name} (${formatPts(prevSlot.points)})`
              : "Cycle to previous traveler's run",
            startDeg: 135,
            endDeg: 225,
            orientation: "horizontal",
            disabled: !canCycleRuns,
            icon: <ChevronLeft className="w-3.5 h-3.5 shrink-0" />,
            onClick: () => onReplayPrev?.(),
          },
        ]
      : [
          {
            id: "sail-hud-button",
            label: "Sail",
            pointsText: formatPts(sailPoints),
            pointsId: "sail-points-readout",
            title: canSail
              ? `Sail across the seas (${formatPts(sailPoints)} spent)`
              : `Must be at a seaport to sail (${formatPts(sailPoints)} spent)`,
            startDeg: -135,
            endDeg: -45,
            orientation: "vertical",
            active: playerMode === "sail",
            activeFill: "#1f4b66",
            disabled: controlsDisabled || (playerMode !== "sail" && !canSail),
            icon: <Ship className="w-3.5 h-3.5 shrink-0" />,
            onClick: () => onSelectSail?.(),
          },
          {
            id: "settle-hud-button",
            label: "Settle",
            pointsText: formatPts(settlePoints),
            pointsId: "settle-points-readout",
            title: canSettle
              ? `Enter Settle mode (${formatPts(settlePoints)} spent)`
              : `Make landfall at a city to settle (${formatPts(settlePoints)} spent)`,
            startDeg: -45,
            endDeg: 45,
            orientation: "horizontal",
            active: playerMode === "settle",
            activeFill: "#8b261d",
            disabled:
              controlsDisabled || (playerMode !== "settle" && !canSettle),
            icon: <Home className="w-3.5 h-3.5 shrink-0" />,
            onClick: () => onSelectSettle?.(),
          },
          {
            id: "controller-recenter-button",
            label: "Recenter",
            pointsText: formatPts(totalPoints),
            pointsId: "recenter-total-points-readout",
            title: `Recenter camera on traveler · Total score: ${formatPts(totalPoints)}`,
            startDeg: 45,
            endDeg: 135,
            orientation: "vertical",
            active: false,
            icon: <Crosshair className="w-3.5 h-3.5 shrink-0" />,
            onClick: () => onRecenter?.(),
          },
          {
            id: "wander-hud-button",
            label: "Wander",
            pointsText: formatPts(wanderPoints),
            pointsId: "wander-points-readout",
            title: canWander
              ? `Wander overland (${formatPts(wanderPoints)} spent)`
              : `Dock at a port to wander overland (${formatPts(wanderPoints)} spent)`,
            startDeg: 135,
            endDeg: 225,
            orientation: "horizontal",
            active: playerMode === "wander",
            activeFill: "#8b261d",
            disabled:
              controlsDisabled || (playerMode !== "wander" && !canWander),
            icon: <Compass className="w-3.5 h-3.5 shrink-0" />,
            onClick: () => onSelectWander?.(),
          },
        ];

  return (
    <div
      id="main-controller"
      className="pointer-events-none fixed bottom-4 left-1/2 -translate-x-1/2 z-30 select-none"
      style={{ width: SIZE, height: SIZE }}
    >
      {/* Left flanking wing (Chronicle / Undo / Retry in Playing mode) */}
      {leftSlot && (
        <div
          id="controller-left-actions"
          className="pointer-events-auto absolute right-[calc(100%+12px)] top-1/2 -translate-y-1/2 flex flex-col items-end gap-1.5"
        >
          {leftSlot}
        </div>
      )}

      {/* Right flanking wing (End & Replay / Seal Route in Playing, or Commence Next Round in Reveal) */}
      {rightSlot && (
        <div
          id="controller-right-actions"
          className="pointer-events-auto absolute left-[calc(100%+12px)] top-1/2 -translate-y-1/2 flex flex-col items-start gap-1.5"
        >
          {rightSlot}
        </div>
      )}

      {/* Subtle circular backing shadow */}
      <div
        className="absolute inset-1 rounded-full shadow-[0_6px_22px_rgba(24,16,8,0.45)] pointer-events-none"
        aria-hidden="true"
      />

      {/* Outer Ring SVG — Always Split Into 4 Annular Quadrants */}
      <svg
        id="main-controller-ring-svg"
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        width={SIZE}
        height={SIZE}
        className="absolute inset-0 overflow-visible"
      >
        <g id="main-controller-quadrants">
          {segments.map((seg) => {
            const isHov = hoveredWedgeId === seg.id && !seg.disabled;
            const fill = seg.disabled
              ? "#e7dec7"
              : seg.active
                ? seg.activeFill || "#8b261d"
                : isHov
                  ? "#e3d0a2"
                  : "#f4ead0";
            const midDeg = (seg.startDeg + seg.endDeg) / 2;
            const [lx, ly] = polarToXY(CX, CY, R_LABEL, midDeg);
            const textColor = seg.disabled
              ? "rgba(89,67,42,0.52)"
              : seg.active
                ? "#faf4e4"
                : "#23170e";
            const subColor = seg.disabled
              ? "rgba(89,67,42,0.48)"
              : seg.active
                ? "#f5e3be"
                : "#6b5236";

            const foW = seg.orientation === "vertical" ? 98 : 58;
            const foH = 48;

            return (
              <g
                key={seg.id}
                id={seg.id}
                data-disabled={seg.disabled ? "true" : "false"}
                data-active={seg.active ? "true" : "false"}
                role="button"
                tabIndex={seg.disabled ? -1 : 0}
                aria-disabled={seg.disabled ? "true" : "false"}
                aria-label={seg.label}
                onClick={() => {
                  if (!seg.disabled) seg.onClick();
                }}
                onKeyDown={(e) => {
                  if (!seg.disabled && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    seg.onClick();
                  }
                }}
                onMouseEnter={() => setHoveredWedgeId(seg.id)}
                onMouseLeave={() => setHoveredWedgeId(null)}
                className={`pointer-events-auto outline-none transition-colors ${
                  seg.disabled ? "cursor-not-allowed" : "cursor-pointer"
                }`}
              >
                <title>{seg.title}</title>
                <path
                  d={annularSectorPath(
                    CX,
                    CY,
                    R_INNER,
                    R_OUTER,
                    seg.startDeg,
                    seg.endDeg
                  )}
                  fill={fill}
                  stroke="#59432a"
                  strokeWidth="2"
                />
                <foreignObject
                  x={lx - foW / 2}
                  y={ly - foH / 2}
                  width={foW}
                  height={foH}
                  className="pointer-events-none"
                >
                  <div
                    className="w-full h-full flex flex-col items-center justify-center leading-none text-center px-0.5"
                    style={{ color: textColor }}
                  >
                    {variant === "reveal" ? (
                      <>
                        <div className="flex items-center justify-center gap-0.5">
                          {seg.icon}
                          <span className="text-[8.5px] font-serif-atlas font-bold uppercase tracking-wider">
                            {seg.label}
                          </span>
                        </div>
                        {seg.subLabel && (
                          <span
                            className="text-[9.5px] font-bold truncate max-w-full mt-0.5 leading-tight"
                            style={{ color: textColor }}
                          >
                            {seg.subLabel}
                          </span>
                        )}
                        {seg.pointsText && (
                          <span
                            id={seg.pointsId}
                            className="text-[8.5px] font-mono font-bold truncate max-w-full mt-0.5"
                            style={{ color: subColor }}
                          >
                            {seg.pointsText}
                          </span>
                        )}
                      </>
                    ) : (
                      <>
                        {seg.icon}
                        <span className="text-[9px] font-serif-atlas font-bold uppercase tracking-wider mt-0.5">
                          {seg.label}
                        </span>
                        {seg.pointsText && (
                          <span
                            id={seg.pointsId}
                            className={`text-[8.5px] font-mono font-extrabold truncate max-w-full mt-0.5 ${
                              seg.id === "controller-recenter-button"
                                ? "text-[#8b261d]"
                                : ""
                            }`}
                            style={
                              seg.id === "controller-recenter-button"
                                ? undefined
                                : { color: subColor }
                            }
                          >
                            {seg.pointsText}
                          </span>
                        )}
                      </>
                    )}
                  </div>
                </foreignObject>
              </g>
            );
          })}
          {/* Decorative outer engraved brass hairline */}
          <circle
            cx={CX}
            cy={CY}
            r={R_OUTER - 3}
            fill="none"
            stroke="rgba(89,67,42,0.35)"
            strokeWidth="0.8"
            className="pointer-events-none"
          />
        </g>
      </svg>

      {/* Center Circular Medallion Socket (122px diameter) */}
      <div
        id="main-controller-center"
        className="pointer-events-auto absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[122px] h-[122px] rounded-full flex items-center justify-center"
      >
        {variant === "reveal" ? (
          isOptimalIntroPlaying ? (
            <button
              id="controller-replay-toggle-button"
              data-action="skip"
              type="button"
              onClick={() => onSkipOptimalIntro?.()}
              className="w-[120px] h-[120px] rounded-full bg-[#8b261d] hover:bg-[#a32e23] active:scale-[0.98] text-[#faf4e4] border-2 border-[#f6eed9] shadow-[inset_0_2px_10px_rgba(24,10,6,0.35)] flex flex-col items-center justify-center px-3 text-center transition cursor-pointer"
              title="Skip Optimal Route replay and view all expedition routes"
            >
              <SkipForward className="w-7 h-7 fill-current mb-1" />
              <span className="font-serif-atlas text-sm font-bold uppercase tracking-widest leading-none">
                Skip
              </span>
              <span className="text-[9px] text-[#f4e4c1] truncate max-w-[94px] mt-1 font-medium">
                View All Routes
              </span>
            </button>
          ) : (
            <button
              id="controller-replay-toggle-button"
              data-action={
                replayState === "playing"
                  ? "pause"
                  : replayState === "paused"
                    ? "resume"
                    : "replay"
              }
              type="button"
              onClick={() => onReplayToggle?.()}
              className="w-[120px] h-[120px] rounded-full bg-[#8b261d] hover:bg-[#a32e23] active:scale-[0.98] text-[#faf4e4] border-2 border-[#f6eed9] shadow-[inset_0_2px_10px_rgba(24,10,6,0.35)] flex flex-col items-center justify-center px-3 text-center transition cursor-pointer"
              title={
                replayState === "playing"
                  ? "Pause expedition replay"
                  : replayState === "paused"
                    ? "Resume expedition replay"
                    : `Replay ${selectedRunLabel}`
              }
            >
              {replayState === "playing" ? (
                <Pause className="w-7 h-7 fill-current mb-1" />
              ) : replayState === "paused" ? (
                <Play className="w-7 h-7 fill-current ml-0.5 mb-1" />
              ) : (
                <RotateCcw className="w-6 h-6 mb-1" />
              )}
              <span className="font-serif-atlas text-xs font-bold uppercase tracking-widest leading-none">
                {replayState === "playing"
                  ? "Pause"
                  : replayState === "paused"
                    ? "Resume"
                    : "Replay"}
              </span>
              <span className="text-[9px] text-[#f4e4c1] truncate max-w-[94px] mt-1 font-medium">
                {selectedRunLabel}
              </span>
            </button>
          )
        ) : playerMode === "settle" ? (
          <button
            id="settle-next-event-button"
            type="button"
            disabled={controlsDisabled || !nextSettleEvent}
            onMouseEnter={() => {
              if (nextSettleEvent && !controlsDisabled) {
                onHoverSettleChange?.(true);
              }
            }}
            onMouseLeave={() => onHoverSettleChange?.(false)}
            onFocus={() => {
              if (nextSettleEvent && !controlsDisabled) {
                onHoverSettleChange?.(true);
              }
            }}
            onBlur={() => onHoverSettleChange?.(false)}
            onClick={() => {
              if (nextSettleEvent && !controlsDisabled) {
                onConfirmSettle?.();
              }
            }}
            title={
              nextSettleEvent
                ? `Hover to preview · Click to settle to ${nextSettleEvent.dateLabel} (${nextSettleEvent.title})`
                : `No further historical events for ${polityName}`
            }
            className={`w-[120px] h-[120px] rounded-full border-2 shadow-[inset_0_2px_10px_rgba(24,10,6,0.32)] flex flex-col items-center justify-center px-2.5 text-center transition ${
              !nextSettleEvent || controlsDisabled
                ? "bg-[#dcd1b7] border-[#856b49] text-[#574430] cursor-not-allowed"
                : isHoveringSettle
                  ? "bg-[#a62e23] border-[#f9e7b7] text-[#fffaf0] ring-2 ring-[#d4a847] cursor-pointer"
                  : "bg-[#8b261d] hover:bg-[#a62e23] border-[#f6eed9] text-[#faf4e4] cursor-pointer"
            }`}
          >
            {nextSettleEvent ? (
              <>
                <span className="text-[8px] uppercase tracking-[0.16em] font-bold text-[#f3dfb8] leading-none">
                  {isHoveringSettle ? "Previewing" : "Settle To"}
                </span>
                <span
                  id="settle-next-event-date"
                  className="font-serif-atlas text-sm font-bold leading-tight mt-1"
                >
                  {nextSettleEvent.dateLabel}
                </span>
                <span
                  id="settle-next-event-title"
                  className="text-[9.5px] leading-[1.15] text-[#f7ebd1] line-clamp-2 mt-0.5 max-w-[98px]"
                >
                  {nextSettleEvent.title}
                </span>
              </>
            ) : (
              <>
                <Home className="w-4 h-4 mb-1 opacity-60" />
                <span className="font-serif-atlas text-[11px] font-bold leading-tight">
                  No Further Events
                </span>
              </>
            )}
          </button>
        ) : (
          <CompassCore
            disabled={controlsDisabled}
            onVectorChange={(v) => onVectorChange?.(v)}
          />
        )}
      </div>
    </div>
  );
}
