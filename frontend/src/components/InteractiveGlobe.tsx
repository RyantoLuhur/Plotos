import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  ARC_POINTS,
  GLOBE_LOCATIONS,
  GLOBE_VECTORS,
  GRATICULE_LINES,
  LAND_DOTS,
  rotateWith,
  type GlobeLocation,
  type Vec3,
} from "./globeMath";

export { GLOBE_LOCATIONS };
export type { GlobeLocation };

interface ProjectedPin {
  loc: GlobeLocation;
  sx: number;
  sy: number;
  z: number;
}

interface InteractiveGlobeProps {
  variant?: "hero" | "picker";
  selectedLocation?: string;
  onSelectLocation?: (location: string) => void;
  highlightedQuery?: string;
}

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

export function InteractiveGlobe({
  variant = "hero",
  selectedLocation = "Worldwide",
  onSelectLocation,
  highlightedQuery = "",
}: InteractiveGlobeProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hovered, setHovered] = useState<GlobeLocation | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isPinHover, setIsPinHover] = useState(false);

  const propsRef = useRef({ variant, selectedLocation, highlightedQuery });
  propsRef.current = { variant, selectedLocation, highlightedQuery };

  const stateRef = useRef({
    yaw: -0.35,
    pitch: 0.28,
    targetYaw: null as number | null,
    targetPitch: null as number | null,
    velY: 0,
    velP: 0,
    dragging: false,
    lastX: 0,
    lastY: 0,
    dragDistance: 0,
    projectedPins: [] as ProjectedPin[],
  });

  const sizeRef = useRef({ w: 1, h: 1, dpr: 1 });
  const visibleRef = useRef(true);
  const pausedRef = useRef(false);
  const reducedRef = useRef(false);
  const dirtyRef = useRef(true);

  // Fly to the selected city when it changes outside this component.
  useEffect(() => {
    const match = GLOBE_LOCATIONS.find(
      (loc) => loc.name.toLowerCase() === selectedLocation.toLowerCase()
    );
    if (!match) return;
    const state = stateRef.current;
    state.targetYaw = (-match.lon * Math.PI) / 180;
    state.targetPitch = ((match.lat * Math.PI) / 180) * 0.65;
    dirtyRef.current = true;
  }, [selectedLocation]);

  // Redraw for prop or highlight changes even when the globe is still.
  useEffect(() => {
    dirtyRef.current = true;
  }, [variant, selectedLocation, highlightedQuery]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const rot: Vec3 = { x: 0, y: 0, z: 0 };

    const draw = () => {
      const { w, h, dpr } = sizeRef.current;
      if (w <= 1 || h <= 1) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const {
        variant: variantNow,
        selectedLocation: selectedNow,
        highlightedQuery: queryNow,
      } = propsRef.current;
      const state = stateRef.current;
      const { yaw, pitch } = state;
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const cosP = Math.cos(pitch);
      const sinP = Math.sin(pitch);

      const cx = w / 2;
      const cy = h / 2;
      const radius = Math.min(w, h) * (variantNow === "hero" ? 0.37 : 0.41);

      // Outer ambient halo (Royal Indigo + Growth Emerald aura).
      const halo = ctx.createRadialGradient(
        cx - radius * 0.25,
        cy - radius * 0.25,
        radius * 0.2,
        cx,
        cy,
        radius * 1.38
      );
      halo.addColorStop(0, "rgba(55, 48, 163, 0.11)");
      halo.addColorStop(0.55, "rgba(5, 150, 105, 0.05)");
      halo.addColorStop(1, "rgba(248, 250, 252, 0)");
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 1.38, 0, Math.PI * 2);
      ctx.fill();

      // Orbital rings (hero only).
      if (variantNow === "hero") {
        ctx.save();
        ctx.strokeStyle = "rgba(55, 48, 163, 0.14)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, radius * 1.15, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = "rgba(5, 150, 105, 0.22)";
        ctx.setLineDash([4, 8]);
        ctx.beginPath();
        ctx.ellipse(cx, cy, radius * 1.24, radius * 0.42, -0.32, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Sphere base (crisp pearl-white to soft slate shading).
      const sphereGrad = ctx.createRadialGradient(
        cx - radius * 0.35,
        cy - radius * 0.35,
        radius * 0.08,
        cx,
        cy,
        radius
      );
      sphereGrad.addColorStop(0, "#FFFFFF");
      sphereGrad.addColorStop(0.5, "#F1F5F9");
      sphereGrad.addColorStop(0.88, "#E2E8F0");
      sphereGrad.addColorStop(1, "#CBD5E1");

      ctx.fillStyle = sphereGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();

      // Crisp hairline sphere rim.
      ctx.strokeStyle = "rgba(55, 48, 163, 0.18)";
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.stroke();

      // Subtle latitude / longitude graticule, broken at the horizon.
      ctx.strokeStyle = "rgba(15, 23, 42, 0.06)";
      ctx.lineWidth = 0.75;
      for (let lineIdx = 0; lineIdx < GRATICULE_LINES.length; lineIdx++) {
        const line = GRATICULE_LINES[lineIdx];
        ctx.beginPath();
        let started = false;
        for (let i = 0; i < line.length; i++) {
          rotateWith(line[i], cosY, sinY, cosP, sinP, rot);
          if (rot.z > 0) {
            const sx = cx + rot.x * radius;
            const sy = cy + rot.y * radius;
            if (!started) {
              ctx.moveTo(sx, sy);
              started = true;
            } else {
              ctx.lineTo(sx, sy);
            }
          } else {
            started = false;
          }
        }
        ctx.stroke();
      }

      // Continent dot-matrix. Fixed fill colour + globalAlpha avoids
      // allocating a new rgba() string for every dot on every frame.
      const dotSize = variantNow === "hero" ? 1.5 : 1.1;
      const halfDot = dotSize / 2;
      ctx.fillStyle = "#1E293B";
      // OPT-020: bucket the depth alpha into a few levels so we set
      // ctx.globalAlpha a handful of times per frame instead of ~2,800.
      const ALPHA_BUCKETS = 8;
      let lastBucket = -1;
      for (let i = 0; i < LAND_DOTS.length; i++) {
        rotateWith(LAND_DOTS[i], cosY, sinY, cosP, sinP, rot);
        if (rot.z > -0.05) {
          const alpha = Math.max(0.14, Math.min(0.72, (rot.z + 0.05) * 0.75));
          const bucket = Math.round(alpha * ALPHA_BUCKETS);
          if (bucket !== lastBucket) {
            ctx.globalAlpha = bucket / ALPHA_BUCKETS;
            lastBucket = bucket;
          }
          ctx.fillRect(
            cx + rot.x * radius - halfDot,
            cy + rot.y * radius - halfDot,
            dotSize,
            dotSize
          );
        }
      }
      ctx.globalAlpha = 1;

      // Elevated connection arcs between cities.
      for (let arcIdx = 0; arcIdx < ARC_POINTS.length; arcIdx++) {
        const points = ARC_POINTS[arcIdx];
        ctx.beginPath();
        let started = false;
        for (let i = 0; i < points.length; i++) {
          rotateWith(points[i], cosY, sinY, cosP, sinP, rot);
          if (rot.z > 0) {
            const sx = cx + rot.x * radius;
            const sy = cy + rot.y * radius;
            if (!started) {
              ctx.moveTo(sx, sy);
              started = true;
            } else {
              ctx.lineTo(sx, sy);
            }
          } else {
            started = false;
          }
        }
        ctx.strokeStyle =
          arcIdx % 2 === 0 ? "rgba(55, 48, 163, 0.55)" : "rgba(5, 150, 105, 0.5)";
        ctx.lineWidth = variantNow === "hero" ? 1.45 : 1.1;
        ctx.stroke();
      }

      // Interactive city pins.
      const nextPins: ProjectedPin[] = [];
      const query = queryNow.trim().toLowerCase();
      const selectedLower = selectedNow.toLowerCase();

      for (let i = 0; i < GLOBE_LOCATIONS.length; i++) {
        const loc = GLOBE_LOCATIONS[i];
        rotateWith(GLOBE_VECTORS[i], cosY, sinY, cosP, sinP, rot);
        const sx = cx + rot.x * radius;
        const sy = cy + rot.y * radius;
        nextPins.push({ loc, sx, sy, z: rot.z });

        if (rot.z <= 0.05) continue;

        const isSelected = loc.name.toLowerCase() === selectedLower;
        const isMatch =
          query.length > 0 &&
          (loc.name.toLowerCase().includes(query) ||
            loc.region.toLowerCase().includes(query));
        const isActive = isSelected || isMatch;

        if (isActive) {
          ctx.fillStyle = "rgba(5, 150, 105, 0.22)";
          ctx.beginPath();
          ctx.arc(sx, sy, variantNow === "hero" ? 10 : 8, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.fillStyle = isActive ? "#059669" : "#3730A3";
        ctx.beginPath();
        ctx.arc(sx, sy, isActive ? 4.2 : 3, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = "#FFFFFF";
        ctx.lineWidth = 1.2;
        ctx.stroke();

        if (isSelected && variantNow === "picker") {
          ctx.font = "500 10px Inter, system-ui, sans-serif";
          const label = `${loc.name} · Active`;
          const tw = ctx.measureText(label).width;
          const bx = Math.min(w - tw - 18, Math.max(8, sx + 8));
          const by = Math.max(14, sy - 10);
          ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
          ctx.strokeStyle = "rgba(5, 150, 105, 0.45)";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect(bx, by - 11, tw + 12, 18, 9);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = "#0F172A";
          ctx.fillText(label, bx + 6, by + 1);
        }
      }
      state.projectedPins = nextPins;
    };

    // Resize only when the element actually changes size.
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      const bw = Math.round(w * dpr);
      const bh = Math.round(h * dpr);
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw;
        canvas.height = bh;
      }
      sizeRef.current = { w, h, dpr };
      dirtyRef.current = true;
    };

    let rafId = 0;
    let disposed = false;

    const tick = () => {
      if (disposed) return;
      rafId = window.requestAnimationFrame(tick);

      const state = stateRef.current;
      let moving = false;

      if (!state.dragging) {
        if (state.targetYaw !== null && state.targetPitch !== null) {
          const dy = Math.atan2(
            Math.sin(state.targetYaw - state.yaw),
            Math.cos(state.targetYaw - state.yaw)
          );
          const dp = state.targetPitch - state.pitch;
          if (Math.abs(dy) > 0.002 || Math.abs(dp) > 0.002) {
            state.yaw += dy * 0.08;
            state.pitch += dp * 0.08;
            moving = true;
          } else {
            state.yaw = state.targetYaw;
            state.pitch = state.targetPitch;
            state.targetYaw = null;
            state.targetPitch = null;
            dirtyRef.current = true;
          }
        } else if (
          Math.abs(state.velY) > 0.00008 ||
          Math.abs(state.velP) > 0.00008
        ) {
          state.yaw += state.velY;
          state.pitch = clamp(state.pitch + state.velP, -0.95, 0.95);
          state.velY *= 0.94;
          state.velP *= 0.94;
          moving = true;
        } else {
          state.velY = 0;
          state.velP = 0;
          if (!reducedRef.current && !pausedRef.current && !document.hidden) {
            state.yaw +=
              propsRef.current.variant === "hero" ? 0.0018 : 0.0014;
            moving = true;
          }
        }
      }

      if (moving) dirtyRef.current = true;
      if (dirtyRef.current) {
        dirtyRef.current = false;
        draw();
      }
    };

    const startLoop = () => {
      if (!rafId && !disposed && visibleRef.current && !document.hidden) {
        rafId = window.requestAnimationFrame(tick);
      }
    };
    const stopLoop = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas);
    resize();

    // Stop rendering entirely while off-screen.
    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        visibleRef.current = entry.isIntersecting;
        if (entry.isIntersecting) {
          dirtyRef.current = true;
          startLoop();
        } else {
          stopLoop();
        }
      },
      { threshold: 0 }
    );
    intersectionObserver.observe(canvas);

    const onVisibilityChange = () => {
      if (document.hidden) {
        stopLoop();
      } else {
        dirtyRef.current = true;
        startLoop();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedRef.current = motionQuery.matches;
    const onMotionChange = () => {
      reducedRef.current = motionQuery.matches;
      dirtyRef.current = true;
    };
    motionQuery.addEventListener("change", onMotionChange);

    if (!document.hidden) startLoop();

    return () => {
      disposed = true;
      stopLoop();
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      motionQuery.removeEventListener("change", onMotionChange);
    };
  }, []);

  const findPinAt = (clientX: number, clientY: number): GlobeLocation | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    let best: GlobeLocation | null = null;
    let bestDist = 18;
    for (const pin of stateRef.current.projectedPins) {
      if (pin.z <= 0.05) continue;
      const distance = Math.hypot(pin.sx - x, pin.sy - y);
      if (distance < bestDist) {
        bestDist = distance;
        best = pin.loc;
      }
    }
    return best;
  };

  const resetPointer = () => {
    const state = stateRef.current;
    state.dragging = false;
    setIsDragging(false);
    setIsPinHover(false);
    setHovered(null);
    pausedRef.current = document.activeElement === canvasRef.current;
    dirtyRef.current = true;
  };

  const rotateWithKeyboard = (event: KeyboardEvent<HTMLCanvasElement>) => {
    const state = stateRef.current;
    const step = event.shiftKey ? 0.24 : 0.09;
    switch (event.key) {
      case "ArrowLeft":
        state.yaw -= step;
        break;
      case "ArrowRight":
        state.yaw += step;
        break;
      case "ArrowUp":
        state.pitch = clamp(state.pitch - step, -0.95, 0.95);
        break;
      case "ArrowDown":
        state.pitch = clamp(state.pitch + step, -0.95, 0.95);
        break;
      case "Home":
        state.yaw = -0.35;
        state.pitch = 0.28;
        break;
      default:
        return;
    }
    event.preventDefault();
    state.targetYaw = null;
    state.targetPitch = null;
    state.velY = 0;
    state.velP = 0;
    dirtyRef.current = true;
  };

  return (
    <div
      className={`interactive-globe interactive-globe--${variant} ${
        isDragging ? "is-dragging" : ""
      }`}
      role="region"
      aria-label="Interactive 3D career globe. Drag or use arrow keys to rotate, then choose a city from the location list."
    >
      <canvas
        ref={canvasRef}
        role="img"
        tabIndex={0}
        aria-label="Career globe. Drag or use arrow keys to rotate. Choose a city from the location list that follows."
        style={{ cursor: isDragging ? "grabbing" : isPinHover ? "pointer" : "grab" }}
        onPointerDown={(event) => {
          const state = stateRef.current;
          state.dragging = true;
          state.targetYaw = null;
          state.targetPitch = null;
          state.lastX = event.clientX;
          state.lastY = event.clientY;
          state.dragDistance = 0;
          pausedRef.current = true;
          setIsDragging(true);
          dirtyRef.current = true;
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const state = stateRef.current;
          if (state.dragging) {
            const dx = event.clientX - state.lastX;
            const dy = event.clientY - state.lastY;
            state.lastX = event.clientX;
            state.lastY = event.clientY;
            state.dragDistance += Math.hypot(dx, dy);
            const rotY = dx * 0.0065;
            const rotP = dy * 0.0065;
            state.yaw += rotY;
            state.pitch = clamp(state.pitch + rotP, -0.95, 0.95);
            state.velY = rotY * 0.7;
            state.velP = rotP * 0.7;
            dirtyRef.current = true;
          } else {
            const hit = findPinAt(event.clientX, event.clientY);
            setHovered((previous) =>
              previous?.name === hit?.name ? previous : hit
            );
            setIsPinHover(Boolean(hit));
          }
        }}
        onPointerUp={(event) => {
          const state = stateRef.current;
          state.dragging = false;
          setIsDragging(false);
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
          if (state.dragDistance < 6) {
            const hit = findPinAt(event.clientX, event.clientY);
            if (hit) onSelectLocation?.(hit.name);
          }
          dirtyRef.current = true;
        }}
        onPointerCancel={resetPointer}
        onPointerLeave={resetPointer}
        onPointerEnter={() => {
          pausedRef.current = true;
        }}
        onFocus={() => {
          pausedRef.current = true;
        }}
        onBlur={() => {
          pausedRef.current = false;
          dirtyRef.current = true;
        }}
        onKeyDown={rotateWithKeyboard}
      />

      <div className="globe-a11y-list" role="group" aria-label="Choose a city">
        {GLOBE_LOCATIONS.map((loc) => (
          <button
            key={loc.name}
            type="button"
            aria-pressed={loc.name.toLowerCase() === selectedLocation.toLowerCase()}
            onClick={() => {
              onSelectLocation?.(loc.name);
              canvasRef.current?.focus();
            }}
          >
            <span>{loc.name}</span>
            <small>{loc.region}</small>
          </button>
        ))}
      </div>

      {hovered && (
        <div className="globe-hover-pill" aria-live="polite">
          <span className="globe-dot" aria-hidden="true" />
          <span>{hovered.name}</span>
          <span className="globe-region">{hovered.region}</span>
        </div>
      )}
      {variant === "hero" && (
        <span className="globe-hint" aria-hidden="true">
          DRAG TO ROTATE · CLICK PIN TO SELECT
        </span>
      )}
    </div>
  );
}
