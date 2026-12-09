"use client";

import React, { useEffect, useRef, useState } from "react";

export interface HelmVector {
  dx: number;
  dy: number;
  active: boolean;
  /** Quantized to 180 distinct headings (0..358 degrees in 2-degree increments) */
  headingDeg: number;
  bearingRad: number;
  thrust: number;
}

interface MobileJoystickProps {
  onVectorChange: (vec: HelmVector) => void;
  disabled?: boolean;
}

const NUM_HEADINGS = 180; // 180 distinct headings around 360° (2° resolution)
const STEP_DEG = 360 / NUM_HEADINGS; // 2°

function quantizeHeading180(deg: number): number {
  const wrapped = ((deg % 360) + 360) % 360;
  const idx = Math.round(wrapped / STEP_DEG) % NUM_HEADINGS;
  return idx * STEP_DEG;
}

/**
 * Bottom-Center 180-Heading Compass Helm Joystick
 *   - Supports direct mouse/touch dragging with 180 quantized compass headings (2° steps)
 *   - Controlled seamlessly by Arrow Keys (or W/A/D):
 *       Left / Right arrows rotate the compass heading across all 180 headings
 *       Up arrow pushes the joystick forward along the selected heading
 */
export default function MobileJoystick({
  onVectorChange,
  disabled = false,
}: MobileJoystickProps) {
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

  const maxRadius = 40;

  // Keyboard listeners: Left/Right change heading (180 steps), Up pushes joystick!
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
        // Immediate 1-step (2°) crisp response on initial key press for fine steering!
        if (!st.keys.has(k)) {
          if (k === "arrowleft" || k === "a") {
            st.rawHeadingDeg = ((st.rawHeadingDeg - STEP_DEG) % 360 + 360) % 360;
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

  // 60fps smooth helm integration & DOM visual sync (zero React re-renders per frame!)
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
            ((st.rawHeadingDeg - turnSpeedDegPerSec * dt) % 360 + 360) % 360;
          st.snappedHeadingDeg = quantizeHeading180(st.rawHeadingDeg);
        } else if (turnRight && !turnLeft) {
          st.rawHeadingDeg =
            (st.rawHeadingDeg + turnSpeedDegPerSec * dt) % 360;
          st.snappedHeadingDeg = quantizeHeading180(st.rawHeadingDeg);
        }

        st.targetThrust = pushUp ? 1.0 : 0.0;
      }

      // Velvet-smooth analog thrust ramp
      const blend = 1 - Math.exp(-dt * 15);
      st.smoothThrust += (st.targetThrust - st.smoothThrust) * blend;
      if (st.smoothThrust < 0.01 && st.targetThrust === 0) {
        st.smoothThrust = 0;
      }

      const bearingRad = (st.snappedHeadingDeg * Math.PI) / 180;
      const sinB = Math.sin(bearingRad);
      const cosB = Math.cos(bearingRad);

      const knobX = sinB * st.smoothThrust * maxRadius;
      const knobY = -cosB * st.smoothThrust * maxRadius;

      if (knobRef.current) {
        knobRef.current.style.transform = `translate3d(${knobX.toFixed(1)}px, ${knobY.toFixed(1)}px, 0)`;
      }
      if (needleRef.current) {
        needleRef.current.style.transform = `rotate(${st.snappedHeadingDeg}deg)`;
      }
      if (readoutRef.current) {
        readoutRef.current.textContent = `${String(Math.round(st.snappedHeadingDeg)).padStart(3, "0")}°`;
      }

      onVecRef.current({
        dx: sinB * st.smoothThrust,
        dy: cosB * st.smoothThrust,
        active: st.smoothThrust > 0.02,
        headingDeg: st.snappedHeadingDeg,
        bearingRad,
        thrust: st.smoothThrust,
      });
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const updateFromPointer = (clientX: number, clientY: number) => {
    if (disabled) return;
    const el = baseRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);

    const st = stateRef.current;
    st.pointerActive = true;

    if (dist > 3) {
      const rawDeg = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
      st.rawHeadingDeg = rawDeg;
      st.snappedHeadingDeg = quantizeHeading180(rawDeg);
    }
    st.targetThrust = dist > 6 ? Math.min(1.0, dist / maxRadius) : 0.0;
  };

  const releasePointer = () => {
    stateRef.current.pointerActive = false;
    stateRef.current.targetThrust = 0;
    setIsPointerDragging(false);
  };

  return (
    <div
      id="compass-helm-joystick"
      className="pointer-events-auto fixed bottom-[4.4rem] left-1/2 -translate-x-1/2 z-30 select-none touch-none flex flex-col items-center"
    >
      <div
        id="compass-helm-panel"
        className="atlas-paper px-3 pt-2 pb-1.5 flex flex-col items-center shadow-lg"
      >
        {/* Circular 180-Heading Brass & Parchment Compass Dial */}
        <div
          id="compass-helm-dial"
          ref={baseRef}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setIsPointerDragging(true);
            updateFromPointer(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (!stateRef.current.pointerActive) return;
            updateFromPointer(e.clientX, e.clientY);
          }}
          onPointerUp={releasePointer}
          onPointerCancel={releasePointer}
          className={`relative w-28 h-28 rounded-full bg-[#efe2c4] border-2 border-[#59432a] shadow-[inset_0_2px_8px_rgba(35,23,14,0.22)] flex items-center justify-center ${
            isPointerDragging ? "cursor-grabbing" : "cursor-grab"
          }`}
          title="Drag helm in 180 headings, or use Left/Right arrows to aim heading & Up arrow to push"
        >
          {/* Fine 180-heading compass graduation ring SVG */}
          <svg
            id="compass-helm-graduation-ring"
            viewBox="0 0 100 100"
            className="absolute inset-0 w-full h-full pointer-events-none"
          >
            <circle
              cx="50"
              cy="50"
              r="46"
              fill="none"
              stroke="rgba(89,67,42,0.45)"
              strokeWidth="0.7"
            />
            <circle
              cx="50"
              cy="50"
              r="26"
              fill="none"
              stroke="rgba(89,67,42,0.25)"
              strokeDasharray="2 2"
              strokeWidth="0.6"
            />
            {Array.from({ length: 36 }).map((_, i) => {
              const ang = (i * 10 * Math.PI) / 180;
              const isCard = i % 9 === 0;
              const r1 = isCard ? 39 : i % 3 === 0 ? 41.5 : 43.5;
              const r2 = 46;
              return (
                <line
                  key={i}
                  x1={50 + Math.sin(ang) * r1}
                  y1={50 - Math.cos(ang) * r1}
                  x2={50 + Math.sin(ang) * r2}
                  y2={50 - Math.cos(ang) * r2}
                  stroke={isCard ? "#8b261d" : "rgba(59,36,20,0.55)"}
                  strokeWidth={isCard ? "1.3" : "0.65"}
                />
              );
            })}
          </svg>

          <span className="absolute top-1.5 text-[9px] font-serif-atlas font-extrabold text-[#8b261d] pointer-events-none">
            N
          </span>
          <span className="absolute bottom-1 text-[9px] font-serif-atlas font-bold text-[#574430] pointer-events-none">
            S
          </span>
          <span className="absolute left-2 text-[9px] font-serif-atlas font-bold text-[#574430] pointer-events-none">
            W
          </span>
          <span className="absolute right-2 text-[9px] font-serif-atlas font-bold text-[#574430] pointer-events-none">
            E
          </span>

          {/* Rotating 180-heading brass indicator needle */}
          <div
            id="compass-helm-needle"
            ref={needleRef}
            className="absolute inset-0 pointer-events-none flex justify-center"
            style={{ transform: "rotate(0deg)" }}
          >
            <div className="mt-2.5 w-0 h-0 border-l-[5px] border-l-transparent border-r-[5px] border-r-transparent border-b-[11px] border-b-[#8b261d]" />
          </div>

          {/* Center Pivot */}
          <div
            id="compass-helm-pivot"
            className="w-2.5 h-2.5 rounded-full bg-[#59432a] pointer-events-none"
          />

          {/* Pushable Crimson & Brass Helm Knob */}
          <div
            id="compass-helm-knob"
            ref={knobRef}
            className="absolute w-8 h-8 rounded-full bg-[#8b261d] border-2 border-[#f6eed9] shadow-md pointer-events-none flex items-center justify-center"
            style={{ transform: "translate3d(0px, 0px, 0)" }}
          >
            <div className="w-2.5 h-2.5 rounded-full bg-[#d4a44a]" />
          </div>
        </div>

        {/* Heading Readout & Key Hint */}
        <div
          id="compass-helm-readout"
          className="mt-1 flex items-center gap-2 text-[10px] font-mono text-[#574430]"
        >
          <span>
            HDG{" "}
            <strong
              id="compass-helm-heading-value"
              ref={readoutRef}
              className="text-[#23170e]"
            >
              000°
            </strong>
          </span>
          <span className="text-[#856b49]">·</span>
          <span className="text-[9px] font-serif-atlas italic">
            ←/→ turn · ↑ push
          </span>
        </div>
      </div>
    </div>
  );
}
