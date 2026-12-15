import React, { useCallback, useEffect, useRef, useState } from 'react';
import { prefersReducedMotion, project, rubberband, SpringValue } from '../physics';

interface AppleSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  stops?: readonly number[];
  valueLabel?: string;
  onChange: (value: number) => void;
  ariaLabel?: string;
}

interface PointerSample {
  x: number;
  t: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function snapValue(v: number, min: number, max: number, step: number): number {
  const snapped = Math.round((v - min) / step) * step + min;
  const fixed = Number(snapped.toFixed(4));
  return clamp(fixed, min, max);
}

function nearestStopIndex(v: number, stops: readonly number[]): number {
  let bestIdx = 0;
  let bestDist = Math.abs(v - stops[0]);
  for (let i = 1; i < stops.length; i++) {
    const dist = Math.abs(v - stops[i]);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}

export function AppleSlider({
  label,
  value,
  min,
  max,
  step = 1,
  stops,
  valueLabel,
  onChange,
  ariaLabel,
}: AppleSliderProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const trackShellRef = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);

  const hasStops = Boolean(stops && stops.length >= 2);
  const effectiveMin = hasStops && stops ? stops[0] : min;
  const effectiveMax = hasStops && stops ? stops[stops.length - 1] : max;
  const range = Math.max(0.0001, effectiveMax - effectiveMin);

  const valueToNorm = useCallback(
    (v: number) => {
      if (hasStops && stops) {
        return nearestStopIndex(v, stops) / (stops.length - 1);
      }
      return clamp((v - effectiveMin) / range, 0, 1);
    },
    [hasStops, stops, effectiveMin, range]
  );

  const normToValue = useCallback(
    (norm: number) => {
      const clamped = clamp(norm, 0, 1);
      if (hasStops && stops) {
        const idx = clamp(Math.round(clamped * (stops.length - 1)), 0, stops.length - 1);
        return stops[idx];
      }
      return snapValue(effectiveMin + clamped * range, effectiveMin, effectiveMax, step);
    },
    [hasStops, stops, effectiveMin, effectiveMax, range, step]
  );

  const posSpring = useRef(new SpringValue(valueToNorm(value)));
  const overshootSpring = useRef(new SpringValue(0));
  const [dragging, setDragging] = useState(false);

  const draggingRef = useRef(false);
  const pointerIdRef = useRef<number | null>(null);
  const grabOffsetPxRef = useRef(0);
  const samplesRef = useRef<PointerSample[]>([]);
  const lastEmittedRef = useRef(value);

  const THUMB_RADIUS = 7.5;

  const applyVisuals = useCallback((norm: number, overshootPx: number) => {
    const clampedNorm = clamp(norm, 0, 1);
    if (fillRef.current) {
      fillRef.current.style.transform = `scaleX(${clampedNorm.toFixed(5)})`;
    }
    if (thumbRef.current) {
      thumbRef.current.style.left = `calc(${THUMB_RADIUS}px + (100% - ${THUMB_RADIUS * 2}px) * ${clampedNorm.toFixed(5)})`;
    }
    if (trackShellRef.current) {
      if (Math.abs(overshootPx) < 0.05) {
        trackShellRef.current.style.transform = '';
      } else {
        const stretch = 1 + Math.min(0.055, Math.abs(overshootPx) / 220);
        const shift = overshootPx * 0.45;
        trackShellRef.current.style.transformOrigin = overshootPx < 0 ? 'right center' : 'left center';
        trackShellRef.current.style.transform = `translate3d(${shift.toFixed(2)}px, 0, 0) scaleX(${stretch.toFixed(4)})`;
      }
    }
  }, []);

  // Sync external value changes smoothly via critically damped Apple spring
  useEffect(() => {
    lastEmittedRef.current = value;
    if (draggingRef.current) return;
    const targetNorm = valueToNorm(value);
    if (Math.abs(posSpring.current.value - targetNorm) < 0.0005) {
      applyVisuals(targetNorm, overshootSpring.current.value);
      return;
    }
    posSpring.current.animateTo(targetNorm, {
      dampingRatio: 1.0,
      response: 0.28,
      onUpdate: (n) => applyVisuals(n, overshootSpring.current.value),
    });
  }, [value, valueToNorm, applyVisuals]);

  useEffect(() => {
    applyVisuals(valueToNorm(value), 0);
    return () => {
      posSpring.current.stop();
      overshootSpring.current.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const computeVelocityNormPerSec = (trackWidth: number): number => {
    const samples = samplesRef.current;
    if (samples.length < 2 || trackWidth <= 0) return 0;
    const last = samples[samples.length - 1];
    // If pointer paused before release, treat release velocity as zero
    if (performance.now() - last.t > 45) return 0;
    let first = samples[0];
    for (let i = samples.length - 2; i >= 0; i--) {
      if (last.t - samples[i].t >= 45) {
        first = samples[i];
        break;
      }
    }
    const dt = (last.t - first.t) / 1000;
    if (dt <= 0.008) return 0;
    const vxPx = (last.x - first.x) / dt;
    return vxPx / trackWidth;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const track = trackRef.current;
    if (!track) return;

    e.preventDefault();
    e.stopPropagation();
    track.setPointerCapture(e.pointerId);
    pointerIdRef.current = e.pointerId;
    draggingRef.current = true;
    setDragging(true);

    // Interrupt any in-flight springs from their live presentation value (§3)
    posSpring.current.stop();
    overshootSpring.current.stop();

    const rect = track.getBoundingClientRect();
    const usableWidth = Math.max(1, rect.width - THUMB_RADIUS * 2);
    const thumbCenterX = rect.left + THUMB_RADIUS + posSpring.current.value * usableWidth;
    const distFromThumb = e.clientX - thumbCenterX;

    // Respect grab offset when grabbing the thumb directly; animate smoothly when tapping track (§2)
    if (Math.abs(distFromThumb) <= 14) {
      grabOffsetPxRef.current = distFromThumb;
    } else {
      grabOffsetPxRef.current = 0;
      const rawNorm = clamp((e.clientX - (rect.left + THUMB_RADIUS)) / usableWidth, 0, 1);
      const nextVal = normToValue(rawNorm);
      const nextNorm = valueToNorm(nextVal);
      if (nextVal !== lastEmittedRef.current) {
        lastEmittedRef.current = nextVal;
        onChange(nextVal);
      }
      posSpring.current.animateTo(nextNorm, {
        dampingRatio: 0.92,
        response: 0.22,
        onUpdate: (n) => applyVisuals(n, overshootSpring.current.value),
      });
    }

    samplesRef.current = [{ x: e.clientX, t: performance.now() }];
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || pointerIdRef.current !== e.pointerId) return;
    const track = trackRef.current;
    if (!track) return;

    const rect = track.getBoundingClientRect();
    const usableWidth = Math.max(1, rect.width - THUMB_RADIUS * 2);
    const adjustedX = e.clientX - grabOffsetPxRef.current;
    const rawPx = adjustedX - (rect.left + THUMB_RADIUS);

    // Soft rubber-band boundary resistance when dragging past 0 or max (§9)
    let overshootPx = 0;
    if (rawPx < 0) {
      overshootPx = rubberband(rawPx, usableWidth, 0.34);
    } else if (rawPx > usableWidth) {
      overshootPx = rubberband(rawPx - usableWidth, usableWidth, 0.34);
    }

    const rawNorm = clamp(rawPx / usableWidth, 0, 1);

    // Direct 1:1 tracking of live presentation value (§2)
    posSpring.current.stop();
    posSpring.current.value = rawNorm;
    posSpring.current.target = rawNorm;
    overshootSpring.current.stop();
    overshootSpring.current.value = overshootPx;
    overshootSpring.current.target = overshootPx;
    applyVisuals(rawNorm, overshootPx);

    const nextVal = normToValue(rawNorm);
    if (nextVal !== lastEmittedRef.current) {
      lastEmittedRef.current = nextVal;
      onChange(nextVal);
    }

    const now = performance.now();
    const samples = samplesRef.current;
    samples.push({ x: e.clientX, t: now });
    if (samples.length > 8) samples.shift();
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || pointerIdRef.current !== e.pointerId) return;
    const track = trackRef.current;
    if (track && track.hasPointerCapture(e.pointerId)) {
      track.releasePointerCapture(e.pointerId);
    }
    pointerIdRef.current = null;
    draggingRef.current = false;
    setDragging(false);

    const usableWidth = Math.max(1, (track?.getBoundingClientRect().width || 200) - THUMB_RADIUS * 2);
    const velNorm = computeVelocityNormPerSec(usableWidth);
    samplesRef.current = [];

    // Controlled momentum projection for discrete coarse-step sliders (clamped to ±1 step on brisk flick) (§5 & §6)
    const isCoarseDiscrete = hasStops && stops ? stops.length <= 9 : (effectiveMax - effectiveMin) / step <= 8;
    let finalVal = lastEmittedRef.current;
    if (isCoarseDiscrete && Math.abs(velNorm) > 1.25 && !prefersReducedMotion()) {
      const projectedPx = posSpring.current.value * usableWidth + project(velNorm * usableWidth, 0.965);
      const projectedNorm = clamp(projectedPx / usableWidth, 0, 1);
      if (hasStops && stops) {
        const curIdx = nearestStopIndex(lastEmittedRef.current, stops);
        const projIdx = clamp(Math.round(projectedNorm * (stops.length - 1)), 0, stops.length - 1);
        const nextIdx = clamp(curIdx + clamp(projIdx - curIdx, -1, 1), 0, stops.length - 1);
        finalVal = stops[nextIdx];
      } else {
        const rawProjectedVal = snapValue(effectiveMin + projectedNorm * range, effectiveMin, effectiveMax, step);
        const delta = clamp(rawProjectedVal - lastEmittedRef.current, -step, step);
        finalVal = snapValue(lastEmittedRef.current + delta, effectiveMin, effectiveMax, step);
      }
      if (finalVal !== lastEmittedRef.current) {
        lastEmittedRef.current = finalVal;
        onChange(finalVal);
      }
    }

    const targetNorm = valueToNorm(finalVal);
    const clampedVel = clamp(velNorm, -4, 4);
    const carriedBounce = Math.abs(clampedVel) > 0.65 ? 0.86 : 1.0;

    posSpring.current.animateTo(targetNorm, {
      dampingRatio: carriedBounce,
      response: 0.26,
      velocity: clampedVel,
      onUpdate: (n) => applyVisuals(n, overshootSpring.current.value),
    });

    if (Math.abs(overshootSpring.current.value) > 0.05) {
      overshootSpring.current.animateTo(0, {
        dampingRatio: 0.72,
        response: 0.34,
        onUpdate: (ov) => applyVisuals(posSpring.current.value, ov),
      });
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null;
    if (hasStops && stops) {
      const idx = nearestStopIndex(value, stops);
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'PageUp') {
        next = stops[clamp(idx + 1, 0, stops.length - 1)];
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown' || e.key === 'PageDown') {
        next = stops[clamp(idx - 1, 0, stops.length - 1)];
      } else if (e.key === 'Home') {
        next = stops[0];
      } else if (e.key === 'End') {
        next = stops[stops.length - 1];
      }
    } else {
      const bigStep = Math.max(step, Math.round((effectiveMax - effectiveMin) / 5 / step) * step);
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = clamp(value + step, effectiveMin, effectiveMax);
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = clamp(value - step, effectiveMin, effectiveMax);
      else if (e.key === 'PageUp') next = clamp(value + bigStep, effectiveMin, effectiveMax);
      else if (e.key === 'PageDown') next = clamp(value - bigStep, effectiveMin, effectiveMax);
      else if (e.key === 'Home') next = effectiveMin;
      else if (e.key === 'End') next = effectiveMax;
    }

    if (next !== null) {
      e.preventDefault();
      e.stopPropagation();
      const snapped = hasStops && stops ? next : snapValue(next, effectiveMin, effectiveMax, step);
      if (snapped !== value) {
        lastEmittedRef.current = snapped;
        onChange(snapped);
      }
    }
  };

  const formattedValue = valueLabel ?? String(value);

  return (
    <div className={`apple-slider-group ${dragging ? 'is-dragging' : ''}`}>
      <div className="apple-slider-head">
        <span className="apple-slider-label">{label}</span>
        <span className="apple-slider-value">{formattedValue}</span>
      </div>
      <div
        ref={trackRef}
        className="apple-slider-hit"
        role="slider"
        tabIndex={0}
        aria-label={ariaLabel || label}
        aria-valuemin={effectiveMin}
        aria-valuemax={effectiveMax}
        aria-valuenow={value}
        aria-valuetext={formattedValue}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onKeyDown={handleKeyDown}
      >
        <div ref={trackShellRef} className="apple-slider-track-shell">
          <div className="apple-slider-track">
            <div ref={fillRef} className="apple-slider-fill" />
          </div>
          <div ref={thumbRef} className="apple-slider-thumb" />
        </div>
      </div>
    </div>
  );
}
