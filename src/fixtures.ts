import { distanceToSegment, pointAlong, pointInPolygon, projectOnWall, snapPoint, snapScalar, wallFrame } from "./geometry";
import type { Fixture, FixtureKind, JobType, Point, QuarterTurn, Side, Wall } from "./types";

export type Anchor = "back" | "corner" | "center";
export type Audience = "ndis" | "private" | "both";

export type FixtureSpec = {
  label: string;
  width: number;
  depth: number;
  affl: number;
  height: number;
  diameter: number;
  anchor: Anchor;
  /** Depth runs into the wall instead of into the room. */
  recess: boolean;
  /** Drawn dashed: ceiling symbol or clearance circle. */
  overhead: boolean;
  electrical: boolean;
  heightLabel: string | null;
  /** Which job types offer this kind. Palette entries can still specialise width and options. */
  audience: Audience;
};

export const FIXTURE_ORDER: FixtureKind[] = [
  "toilet",
  "basin",
  "vanity",
  "shower",
  "bath",
  "grab",
  "grab-l",
  "curtain",
  "niche",
  "mirror",
  "gpo",
  "switch",
  "exhaust",
  "light",
  "turning",
];

const ndis = { recess: false, overhead: false, electrical: false, heightLabel: null, audience: "ndis" as const };
const shared = { recess: false, overhead: false, electrical: false, heightLabel: null, audience: "both" as const };
const residential = { recess: false, overhead: false, electrical: false, heightLabel: null, audience: "private" as const };

export const CATALOG: Record<FixtureKind, FixtureSpec> = {
  toilet: { label: "Toilet", width: 360, depth: 700, affl: 460, height: 0, diameter: 0, anchor: "back", ...ndis },
  "toilet-cc": { label: "Close-coupled", width: 450, depth: 670, affl: 400, height: 0, diameter: 0, anchor: "back", ...residential },
  "toilet-wh": { label: "Wall-hung WC", width: 360, depth: 540, affl: 400, height: 0, diameter: 0, anchor: "back", ...residential },
  basin: { label: "Basin", width: 720, depth: 450, affl: 850, height: 0, diameter: 0, anchor: "back", ...shared },
  vanity: { label: "Vanity", width: 900, depth: 460, affl: 850, height: 0, diameter: 0, anchor: "back", ...shared },
  shower: { label: "Shower", width: 1200, depth: 1200, affl: 0, height: 0, diameter: 0, anchor: "center", ...shared },
  bath: { label: "Bath", width: 1675, depth: 760, affl: 0, height: 0, diameter: 0, anchor: "center", ...shared },
  "bath-free": { label: "Freestanding", width: 1700, depth: 800, affl: 0, height: 0, diameter: 0, anchor: "center", ...residential },
  grab: { label: "Grab rail", width: 600, depth: 82, affl: 800, height: 0, diameter: 0, anchor: "back", ...ndis },
  "grab-l": { label: "L grab", width: 800, depth: 800, affl: 800, height: 700, diameter: 0, anchor: "corner", heightLabel: "Vertical leg", recess: false, overhead: false, electrical: false, audience: "ndis" },
  curtain: { label: "Curtain", width: 1200, depth: 40, affl: 2400, height: 0, diameter: 0, anchor: "back", recess: false, overhead: true, electrical: false, heightLabel: null, audience: "ndis" },
  niche: { label: "Niche", width: 600, depth: 90, affl: 1000, height: 400, diameter: 0, anchor: "back", recess: true, overhead: false, electrical: false, heightLabel: "Opening height", audience: "both" },
  mirror: { label: "Mirror", width: 750, depth: 150, affl: 1050, height: 1100, diameter: 0, anchor: "back", heightLabel: "Cabinet height", recess: false, overhead: false, electrical: false, audience: "both" },
  gpo: { label: "GPO", width: 117, depth: 74, affl: 300, height: 0, diameter: 0, anchor: "back", recess: false, overhead: false, electrical: true, heightLabel: null, audience: "both" },
  switch: { label: "Switch", width: 75, depth: 40, affl: 1100, height: 0, diameter: 0, anchor: "back", recess: false, overhead: false, electrical: true, heightLabel: null, audience: "both" },
  exhaust: { label: "Exhaust", width: 332, depth: 332, affl: 2400, height: 0, diameter: 0, anchor: "center", recess: false, overhead: true, electrical: true, heightLabel: null, audience: "both" },
  light: { label: "Light", width: 220, depth: 220, affl: 2400, height: 0, diameter: 0, anchor: "center", recess: false, overhead: true, electrical: true, heightLabel: null, audience: "ndis" },
  turning: { label: "Turning", width: 1540, depth: 1540, affl: 0, height: 0, diameter: 1540, anchor: "center", ...ndis },
  towel: { label: "Towel rail", width: 600, depth: 80, affl: 900, height: 0, diameter: 0, anchor: "back", ...residential },
  "towel-double": { label: "Double towel", width: 600, depth: 120, affl: 900, height: 0, diameter: 0, anchor: "back", ...residential },
  "towel-heat": { label: "Heated rail", width: 600, depth: 120, affl: 900, height: 800, diameter: 0, anchor: "back", heightLabel: "Rail height", recess: false, overhead: false, electrical: false, audience: "private" },
  hook: { label: "Robe hook", width: 50, depth: 60, affl: 1600, height: 0, diameter: 0, anchor: "back", ...residential },
  roll: { label: "Roll holder", width: 150, depth: 80, affl: 700, height: 0, diameter: 0, anchor: "back", ...residential },
};

export type PaletteItem = {
  key: string;
  label: string;
  audience: Audience;
  kind?: FixtureKind;
  tool?: "door" | "cavity" | "window";
  width?: number;
  depth?: number;
  diameter?: 1540 | 2070;
  screen?: boolean;
  hob?: boolean;
};

/** NDIS order is the original palette. Private is the residential set. `both` items are in each list once. */
const NDIS_PALETTE: PaletteItem[] = [
  { key: "toilet", label: "Toilet", audience: "ndis", kind: "toilet" },
  { key: "basin", label: "Basin", audience: "both", kind: "basin" },
  { key: "vanity", label: "Vanity", audience: "both", kind: "vanity" },
  { key: "shower", label: "Shower", audience: "ndis", kind: "shower" },
  { key: "bath", label: "Bath", audience: "ndis", kind: "bath" },
  { key: "grab", label: "Grab", audience: "ndis", kind: "grab" },
  { key: "grab-l", label: "L grab", audience: "ndis", kind: "grab-l" },
  { key: "curtain", label: "Curtain", audience: "ndis", kind: "curtain" },
  { key: "niche", label: "Niche", audience: "both", kind: "niche" },
  { key: "mirror", label: "Mirror", audience: "both", kind: "mirror" },
  { key: "gpo", label: "GPO", audience: "both", kind: "gpo" },
  { key: "switch", label: "Switch", audience: "both", kind: "switch" },
  { key: "exhaust", label: "Exhaust", audience: "both", kind: "exhaust" },
  { key: "light", label: "Light", audience: "ndis", kind: "light" },
  { key: "turn-1540", label: "Turn 1540", audience: "ndis", kind: "turning", diameter: 1540 },
  { key: "turn-2070", label: "Turn 2070", audience: "ndis", kind: "turning", diameter: 2070 },
];

const PRIVATE_PALETTE: PaletteItem[] = [
  { key: "toilet-cc", label: "Close-coupled", audience: "private", kind: "toilet-cc" },
  { key: "toilet-wh", label: "Wall-hung WC", audience: "private", kind: "toilet-wh" },
  { key: "vanity-600", label: "Vanity 600", audience: "private", kind: "vanity", width: 600, depth: 460 },
  { key: "vanity-750", label: "Vanity 750", audience: "private", kind: "vanity", width: 750, depth: 460 },
  { key: "vanity-900", label: "Vanity 900", audience: "private", kind: "vanity", width: 900, depth: 460 },
  { key: "vanity-1200", label: "Vanity 1200", audience: "private", kind: "vanity", width: 1200, depth: 460 },
  { key: "basin-private", label: "Basin", audience: "both", kind: "basin" },
  { key: "shower-res", label: "Shower", audience: "private", kind: "shower", width: 900, depth: 900, screen: true },
  { key: "bath-1525", label: "Bath 1525", audience: "private", kind: "bath", width: 1525, depth: 700 },
  { key: "bath-1675", label: "Bath 1675", audience: "private", kind: "bath", width: 1675, depth: 750 },
  { key: "bath-free", label: "Freestanding", audience: "private", kind: "bath-free" },
  { key: "towel", label: "Towel rail", audience: "private", kind: "towel" },
  { key: "towel-double", label: "Double towel", audience: "private", kind: "towel-double" },
  { key: "towel-heat", label: "Heated rail", audience: "private", kind: "towel-heat" },
  { key: "hook", label: "Robe hook", audience: "private", kind: "hook" },
  { key: "roll", label: "Roll holder", audience: "private", kind: "roll" },
  { key: "door-820", label: "Door 820", audience: "private", tool: "door" },
  { key: "csd", label: "Cavity slider", audience: "private", tool: "cavity" },
  { key: "mirror-private", label: "Mirror", audience: "both", kind: "mirror" },
  { key: "niche-private", label: "Niche", audience: "both", kind: "niche" },
  { key: "gpo-private", label: "GPO", audience: "both", kind: "gpo" },
  { key: "switch-private", label: "Switch", audience: "both", kind: "switch" },
  { key: "exhaust-private", label: "Exhaust", audience: "both", kind: "exhaust" },
];

export function paletteFor(jobType: JobType): { primary: PaletteItem[]; accessibility: PaletteItem[] } {
  if (jobType !== "private") return { primary: NDIS_PALETTE, accessibility: [] };
  return {
    primary: PRIVATE_PALETTE,
    accessibility: NDIS_PALETTE.filter((item) => item.audience === "ndis"),
  };
}

const DOOR_TOOL: PaletteItem = { key: "door-tool", label: "Hinged door", audience: "both", tool: "door" };
const CAVITY_TOOL: PaletteItem = { key: "cavity-tool", label: "Cavity slider", audience: "both", tool: "cavity" };
const WINDOW_TOOL: PaletteItem = { key: "window-tool", label: "Window", audience: "both", tool: "window" };

export type LibraryCategory = {
  id: string;
  label: string;
  items: PaletteItem[];
};

export type LibraryGroup = {
  heading: string;
  categories: LibraryCategory[];
};

const LIBRARY_GROUPS: { heading: string; categories: { id: string; label: string; keys: string[] }[] }[] = [
  {
    heading: "Sanitary",
    categories: [
      { id: "toilet", label: "Toilet", keys: ["toilet-cc", "toilet-wh", "toilet"] },
      { id: "basin", label: "Basin", keys: ["basin", "basin-private"] },
      { id: "vanity", label: "Vanity", keys: ["vanity-600", "vanity-750", "vanity-900", "vanity-1200", "vanity"] },
      { id: "shower", label: "Shower", keys: ["shower-res", "shower"] },
      { id: "bath", label: "Bath", keys: ["bath-1525", "bath-1675", "bath-free", "bath"] },
    ],
  },
  {
    heading: "Doors & windows",
    categories: [
      { id: "door", label: "Door", keys: ["door-820", "door-tool"] },
      { id: "slider", label: "Cavity slider", keys: ["csd", "cavity-tool"] },
      { id: "window", label: "Window", keys: ["window-tool"] },
    ],
  },
  {
    heading: "Rails & accessibility",
    categories: [
      { id: "grab", label: "Grab", keys: ["grab", "grab-l"] },
      { id: "towel", label: "Towel rail", keys: ["towel", "towel-double", "towel-heat"] },
      { id: "hook", label: "Robe hook", keys: ["hook"] },
      { id: "roll", label: "Roll holder", keys: ["roll"] },
      { id: "curtain", label: "Curtain", keys: ["curtain"] },
      { id: "turning", label: "Turning circle", keys: ["turn-1540", "turn-2070"] },
    ],
  },
  {
    heading: "Cabinetry & storage",
    categories: [
      { id: "mirror", label: "Mirror", keys: ["mirror-private", "mirror"] },
      { id: "niche", label: "Niche", keys: ["niche-private", "niche"] },
    ],
  },
  {
    heading: "Electrical, vent & heating",
    categories: [
      { id: "gpo", label: "GPO", keys: ["gpo-private", "gpo"] },
      { id: "switch", label: "Switch", keys: ["switch-private", "switch"] },
      { id: "exhaust", label: "Exhaust", keys: ["exhaust-private", "exhaust"] },
      { id: "light", label: "Light", keys: ["light"] },
    ],
  },
];

function libraryPool(jobType: JobType): { primary: PaletteItem[]; accessibility: PaletteItem[] } {
  const palette = paletteFor(jobType);
  const tools = jobType === "private" ? [WINDOW_TOOL] : [DOOR_TOOL, CAVITY_TOOL, WINDOW_TOOL];
  return { primary: [...palette.primary, ...tools], accessibility: palette.accessibility };
}

function groupItems(items: readonly PaletteItem[]): LibraryGroup[] {
  const byKey = new Map(items.map((item) => [item.key, item]));
  const groups: LibraryGroup[] = [];
  for (const group of LIBRARY_GROUPS) {
    const categories: LibraryCategory[] = [];
    for (const category of group.categories) {
      const matched = category.keys.map((key) => byKey.get(key)).filter((item): item is PaletteItem => !!item);
      if (matched.length > 0) categories.push({ id: category.id, label: category.label, items: matched });
    }
    if (categories.length > 0) groups.push({ heading: group.heading, categories });
  }
  return groups;
}

/** Categories for the fixture sheet. NDIS-only items on a private plan stay in `accessibility`. */
export function fixtureLibrary(jobType: JobType): { groups: LibraryGroup[]; accessibility: LibraryGroup[] } {
  const pool = libraryPool(jobType);
  return { groups: groupItems(pool.primary), accessibility: groupItems(pool.accessibility) };
}

export function libraryItems(jobType: JobType): PaletteItem[] {
  const pool = libraryPool(jobType);
  return [...pool.primary, ...pool.accessibility];
}

export function variantDetail(item: PaletteItem): string {
  if (item.tool === "door") return "820 mm clear opening";
  if (item.tool === "cavity") return "Cavity sliding door";
  if (item.tool === "window") return "Place on a wall";
  if (!item.kind) return "";
  const spec = CATALOG[item.kind];
  const width = item.width ?? (item.diameter ?? spec.width);
  const depth = item.depth ?? (item.diameter ?? spec.depth);
  const parts = [`${width} × ${depth} mm`];
  if (spec.affl > 0) parts.push(`${spec.affl} AFFL`);
  if (item.screen) parts.push("frameless screen");
  if (spec.height > 0 && spec.heightLabel) parts.push(`${spec.height} mm high`);
  return parts.join(" · ");
}

export function makeFixture(
  kind: FixtureKind,
  patch: Partial<Fixture> & Pick<Fixture, "id" | "x" | "y" | "origin">,
): Fixture {
  const spec = CATALOG[kind];
  const diameter = kind === "turning" ? (patch.diameter && patch.diameter > 0 ? patch.diameter : spec.diameter) : 0;
  const width = kind === "turning" ? diameter : (patch.width ?? spec.width);
  const depth = kind === "turning" ? diameter : (patch.depth ?? spec.depth);
  return {
    rotation: 0,
    affl: spec.affl,
    height: spec.height,
    clearance: false,
    screen: false,
    hob: false,
    locked: false,
    removal: "keep",
    wallId: null,
    along: null,
    side: 1,
    ...patch,
    kind,
    width,
    depth,
    diameter,
  };
}

/** Local point to world. Local +Y is the fixture depth axis. */
export function localToWorld(fixture: Fixture, local: Point): Point {
  const rad = (fixture.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: fixture.x + local.x * cos - local.y * sin,
    y: fixture.y + local.x * sin + local.y * cos,
  };
}

export function fixturePolygon(fixture: Fixture): Point[] {
  const spec = CATALOG[fixture.kind];
  // Local +Y is into the room, except a recess, whose rotation already points +Y into the wall.
  const depth = fixture.depth;
  if (spec.anchor === "center") {
    const w = fixture.width / 2;
    const d = fixture.depth / 2;
    return [
      localToWorld(fixture, { x: -w, y: -d }),
      localToWorld(fixture, { x: w, y: -d }),
      localToWorld(fixture, { x: w, y: d }),
      localToWorld(fixture, { x: -w, y: d }),
    ];
  }
  if (spec.anchor === "corner") {
    return [
      localToWorld(fixture, { x: 0, y: 0 }),
      localToWorld(fixture, { x: fixture.width, y: 0 }),
      localToWorld(fixture, { x: fixture.width, y: depth }),
      localToWorld(fixture, { x: 0, y: depth }),
    ];
  }
  const w = fixture.width / 2;
  return [
    localToWorld(fixture, { x: -w, y: 0 }),
    localToWorld(fixture, { x: w, y: 0 }),
    localToWorld(fixture, { x: w, y: depth }),
    localToWorld(fixture, { x: -w, y: 0 + depth }),
  ];
}

export function hitsFixture(fixture: Fixture, point: Point, slopMm: number): boolean {
  const polygon = fixturePolygon(fixture);
  if (pointInPolygon(point, polygon)) return true;
  for (let i = 0; i < polygon.length; i += 1) {
    if (distanceToSegment(point, polygon[i], polygon[(i + 1) % polygon.length]) <= slopMm) return true;
  }
  if (fixture.kind === "turning") {
    const radius = fixture.diameter / 2 || fixture.width / 2;
    const d = Math.hypot(point.x - fixture.x, point.y - fixture.y);
    if (Math.abs(d - radius) <= slopMm || d <= radius) return true;
  }
  return false;
}

export function attachToWall(wall: Wall, fixture: Fixture, along: number, side: Side): Fixture {
  const frame = wallFrame(wall);
  const spec = CATALOG[fixture.kind];
  if (!frame || spec.anchor === "center") return { ...fixture, wallId: null, along: null };
  const rotation = rotationFor(frame.nx * side, frame.ny * side, spec.recess);
  const fitted = spec.recess ? { ...fixture, depth: Math.min(fixture.depth, wall.thickness) } : fixture;
  const clamped = clampAlong(frame.length, along, fitted.width, spec.anchor, rotation, frame.ux, frame.uy);
  const center = pointAlong(wall, frame, clamped);
  const face = wall.thickness / 2;
  return {
    ...fitted,
    x: center.x + frame.nx * side * face,
    y: center.y + frame.ny * side * face,
    rotation,
    wallId: wall.id,
    along: clamped,
    side,
  };
}

export function reseatFixture(wall: Wall, fixture: Fixture): Fixture {
  if (fixture.along == null || CATALOG[fixture.kind].anchor === "center") {
    return { ...fixture, wallId: null, along: null };
  }
  return attachToWall(wall, fixture, fixture.along, fixture.side);
}

export function snapFixture(
  fixture: Fixture,
  target: Point,
  walls: readonly Wall[],
  roomCenters: readonly { wallId: string; center: Point }[],
  grid: number,
  tolMm: number,
): Fixture {
  const spec = CATALOG[fixture.kind];
  if (spec.anchor === "center") {
    const point = snapPoint(target, grid);
    return { ...fixture, x: point.x, y: point.y, wallId: null, along: null };
  }
  let best: { wall: Wall; offset: number; side: Side; distance: number } | null = null;
  for (const wall of walls) {
    if (wall.id.startsWith("preview-")) continue;
    const frame = wallFrame(wall);
    if (!frame) continue;
    const angle = Math.atan2(frame.uy, frame.ux);
    const nearest = Math.round(angle / (Math.PI / 2)) * (Math.PI / 2);
    let delta = Math.abs(angle - nearest);
    if (delta > Math.PI) delta = Math.PI * 2 - delta;
    if (delta > (12 * Math.PI) / 180) continue;
    const distance = distanceToSegment(target, wall.a, wall.b);
    if (distance > wall.thickness / 2 + tolMm) continue;
    if (best && distance >= best.distance) continue;
    const offset = projectOnWall(wall, target);
    const relX = target.x - (wall.a.x + frame.ux * offset);
    const relY = target.y - (wall.a.y + frame.uy * offset);
    const dot = relX * frame.nx + relY * frame.ny;
    let side: Side = dot >= 0 ? 1 : -1;
    if (Math.abs(dot) < wall.thickness / 2 + 5) {
      const room = roomCenters.find((item) => item.wallId === wall.id);
      if (room) {
        const midX = (wall.a.x + wall.b.x) / 2;
        const midY = (wall.a.y + wall.b.y) / 2;
        const roomDot = (room.center.x - midX) * frame.nx + (room.center.y - midY) * frame.ny;
        side = roomDot >= 0 ? 1 : -1;
      }
    }
    best = { wall, offset, side, distance };
  }
  if (!best) {
    const point = snapPoint(target, grid);
    return { ...fixture, x: point.x, y: point.y, wallId: null, along: null };
  }
  const along = snapScalar(best.offset, grid);
  return attachToWall(best.wall, fixture, along, best.side);
}

function rotationFor(roomX: number, roomY: number, recess: boolean): QuarterTurn {
  const intoX = recess ? -roomX : roomX;
  const intoY = recess ? -roomY : roomY;
  const deg = (Math.atan2(-intoX, intoY) * 180) / Math.PI;
  const norm = ((Math.round(deg / 90) * 90) % 360 + 360) % 360;
  return norm as QuarterTurn;
}

function clampAlong(
  wallLength: number,
  along: number,
  width: number,
  anchor: Anchor,
  rotation: QuarterTurn,
  ux: number,
  uy: number,
): number {
  if (!(wallLength > 0)) return 0;
  if (anchor === "corner") {
    const rad = (rotation * Math.PI) / 180;
    const dot = Math.cos(rad) * ux + Math.sin(rad) * uy;
    if (width >= wallLength) return dot >= 0 ? 0 : wallLength;
    if (dot >= 0) return Math.min(wallLength - width, Math.max(0, along));
    return Math.min(wallLength, Math.max(width, along));
  }
  const half = Math.min(width / 2, wallLength / 2);
  return Math.min(wallLength - half, Math.max(half, along));
}

/** Toilet clearance in local millimetres: 1200 wide, past the front of the pan. */
export function clearancePolygon(fixture: Fixture): Point[] {
  const width = Math.max(1200, fixture.width + 450);
  const depth = fixture.depth + 800;
  const w = width / 2;
  return [
    localToWorld(fixture, { x: -w, y: 0 }),
    localToWorld(fixture, { x: w, y: 0 }),
    localToWorld(fixture, { x: w, y: depth }),
    localToWorld(fixture, { x: -w, y: depth }),
  ];
}
