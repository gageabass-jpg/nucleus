/**
 * What the wall display gets of a commute: the times, and the route as a
 * drawing. The wall's link is a long-lived URL with no sign-in, so the route's
 * real coordinates (which start at the front door) never go into it. Each line
 * is moved and scaled into a box of its own, which keeps its shape and nothing
 * else.
 */

/** The fields read from households/{hid}/commute/{date}_{who}. */
export interface CommuteSource {
  date: string;
  who: "G" | "K";
  shiftStart: string;
  shiftStartMs: number;
  placeLabel?: string;
  durationMin: number;
  usualMin?: number;
  earlierMin?: number;
  windowFrom?: string;
  windowTo?: string;
  leaveBy: string;
  leaveByMs: number;
  routes?: Array<{ polyline?: string }>;
  exit?: { number: string; toward?: string } | null;
  heavy?: boolean;
  live?: boolean;
  checkedAt?: number;
}

export interface RouteDrawing {
  /** Width ÷ height of the box the lines sit in. */
  aspect: number;
  /** Fastest first. Each is [x0, y0, x1, y1, …], 0–1000 across and down the box. */
  lines: number[][];
}

export interface WallCommute {
  date: string;
  who: "G" | "K";
  shiftStart: string;
  shiftStartMs: number;
  placeLabel: string;
  durationMin: number;
  usualMin: number;
  earlierMin: number;
  windowFrom: string | null;
  windowTo: string | null;
  leaveBy: string;
  leaveByMs: number;
  exit: string | null;
  heavy: boolean;
  live: boolean;
  checkedAt: number;
  route: RouteDrawing | null;
}

/** Google's encoded polyline (precision 5) as [lat, lng] pairs. */
export function decodePolyline(str: string): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  let i = 0, lat = 0, lng = 0;
  const next = (): number => {
    let shift = 0, result = 0, b = 0;
    do {
      b = str.charCodeAt(i++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && i < str.length);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < str.length) {
    lat += next();
    lng += next();
    pts.push([lat / 1e5, lng / 1e5]);
  }
  return pts;
}

/** At most `max` points, evenly picked, always with both ends. */
function thin<T>(pts: T[], max: number): T[] {
  if (pts.length <= max) return pts;
  return Array.from({ length: max }, (_, k) => pts[Math.round((k * (pts.length - 1)) / (max - 1))]!);
}

/** The routes as a drawing with no coordinates in it; null when there is no line to draw. */
export function drawRoutes(polylines: string[], maxPoints = 120): RouteDrawing | null {
  const routes = polylines.map(decodePolyline).filter((p) => p.length > 1);
  if (!routes.length) return null;
  const all = routes.flat();
  const lats = all.map((p) => p[0]), lngs = all.map((p) => p[1]);
  const top = Math.max(...lats), bottom = Math.min(...lats);
  const left = Math.min(...lngs), right = Math.max(...lngs);
  // A degree of longitude is narrower than one of latitude away from the equator.
  const k = Math.cos((((top + bottom) / 2) * Math.PI) / 180);
  const w = Math.max((right - left) * k, 1e-6), h = Math.max(top - bottom, 1e-6);
  return {
    aspect: Math.round((w / h) * 100) / 100,
    lines: routes.map((r) => thin(r, maxPoints).flatMap(([la, ln]) => [
      Math.round((((ln - left) * k) / w) * 1000),
      Math.round(((top - la) / h) * 1000),
    ])),
  };
}

export function toWallCommute(c: CommuteSource): WallCommute {
  return {
    date: c.date,
    who: c.who,
    shiftStart: c.shiftStart,
    shiftStartMs: c.shiftStartMs,
    placeLabel: c.placeLabel ?? "work",
    durationMin: c.durationMin,
    usualMin: c.usualMin ?? c.durationMin,
    earlierMin: c.earlierMin ?? 0,
    windowFrom: c.windowFrom ?? null,
    windowTo: c.windowTo ?? null,
    leaveBy: c.leaveBy,
    leaveByMs: c.leaveByMs,
    exit: c.exit?.number ?? null,
    heavy: !!c.heavy,
    live: !!c.live,
    checkedAt: c.checkedAt ?? 0,
    route: drawRoutes((c.routes ?? []).map((r) => r.polyline ?? "").filter(Boolean)),
  };
}
