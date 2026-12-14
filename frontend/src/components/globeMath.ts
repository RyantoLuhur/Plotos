import { LAND_DOT_COORDS } from "./landDots";

export interface GlobeLocation {
  name: string;
  region: string;
  lat: number;
  lon: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export const GLOBE_LOCATIONS: GlobeLocation[] = [
  { name: "London", region: "United Kingdom", lat: 51.5074, lon: -0.1278 },
  { name: "Singapore", region: "Southeast Asia", lat: 1.3521, lon: 103.8198 },
  { name: "New York", region: "United States", lat: 40.7128, lon: -74.006 },
  { name: "San Francisco", region: "United States", lat: 37.7749, lon: -122.4194 },
  { name: "Tokyo", region: "Japan", lat: 35.6762, lon: 139.6503 },
  { name: "Berlin", region: "Germany", lat: 52.52, lon: 13.405 },
  { name: "Sydney", region: "Australia", lat: -33.8688, lon: 151.2093 },
  { name: "Toronto", region: "Canada", lat: 43.6532, lon: -79.3832 },
  { name: "Jakarta", region: "Indonesia", lat: -6.2088, lon: 106.8456 },
];

export const ARCS: Array<[number, number]> = [
  [0, 1], // London -> Singapore
  [0, 2], // London -> New York
  [1, 4], // Singapore -> Tokyo
  [2, 3], // New York -> San Francisco
  [1, 6], // Singapore -> Sydney
  [0, 5], // London -> Berlin
];

export function latLonToVecInto(lat: number, lon: number, out: Vec3): Vec3 {
  const phi = (lat * Math.PI) / 180;
  const theta = (lon * Math.PI) / 180;
  out.x = Math.cos(phi) * Math.sin(theta);
  out.y = -Math.sin(phi);
  out.z = Math.cos(phi) * Math.cos(theta);
  return out;
}

export function latLonToVec(lat: number, lon: number): Vec3 {
  return latLonToVecInto(lat, lon, { x: 0, y: 0, z: 0 });
}

/**
 * Rotate a unit vector by yaw (around Y) then pitch (around X).
 * Pre-computed sines/cosines plus a reusable output object keep the draw loop
 * allocation-free and avoid thousands of trig calls per frame.
 */
export function rotateWith(
  p: Vec3,
  cosY: number,
  sinY: number,
  cosP: number,
  sinP: number,
  out: Vec3
): Vec3 {
  const x1 = p.x * cosY + p.z * sinY;
  const z1 = -p.x * sinY + p.z * cosY;
  out.x = x1;
  out.y = p.y * cosP - z1 * sinP;
  out.z = p.y * sinP + z1 * cosP;
  return out;
}

export function rotatePoint(p: Vec3, yaw: number, pitch: number): Vec3 {
  return rotateWith(
    p,
    Math.cos(yaw),
    Math.sin(yaw),
    Math.cos(pitch),
    Math.sin(pitch),
    { x: 0, y: 0, z: 0 }
  );
}

/** Real land geometry, rasterised to an equirectangular dot grid. */
export const LAND_DOTS: Vec3[] = LAND_DOT_COORDS.map(([lat, lon]) =>
  latLonToVec(lat, lon)
);

export const GLOBE_VECTORS: Vec3[] = GLOBE_LOCATIONS.map((loc) =>
  latLonToVec(loc.lat, loc.lon)
);

function sampleLatLine(lat: number): Vec3[] {
  const points: Vec3[] = [];
  for (let lon = -180; lon <= 180; lon += 8) {
    points.push(latLonToVec(lat, lon));
  }
  return points;
}

function sampleLonLine(lon: number): Vec3[] {
  const points: Vec3[] = [];
  for (let lat = -85; lat <= 85; lat += 8) {
    points.push(latLonToVec(lat, lon));
  }
  return points;
}

/** Static graticule geometry, precomputed once at module load. */
export const GRATICULE_LINES: Vec3[][] = [
  ...[-45, 0, 45].map(sampleLatLine),
  ...[-180, -135, -90, -45, 0, 45, 90, 135].map(sampleLonLine),
];

function buildArc(a: GlobeLocation, b: GlobeLocation, steps = 28): Vec3[] {
  const va = latLonToVec(a.lat, a.lon);
  const vb = latLonToVec(b.lat, b.lon);
  const points: Vec3[] = [];
  for (let t = 0; t <= steps; t++) {
    const u = t / steps;
    const ix = va.x * (1 - u) + vb.x * u;
    const iy = va.y * (1 - u) + vb.y * u;
    const iz = va.z * (1 - u) + vb.z * u;
    const len = Math.hypot(ix, iy, iz) || 1;
    const elev = 1 + Math.sin(u * Math.PI) * 0.14;
    points.push({
      x: (ix / len) * elev,
      y: (iy / len) * elev,
      z: (iz / len) * elev,
    });
  }
  return points;
}

/** Elevated great-circle-ish connection arcs, precomputed once. */
export const ARC_POINTS: Vec3[][] = ARCS.map(([from, to]) =>
  buildArc(GLOBE_LOCATIONS[from], GLOBE_LOCATIONS[to])
);
