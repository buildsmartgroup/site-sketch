import { snapScalar } from "./geometry";
import { clampOpening } from "./openings";
import { clonePlan, roomById, roomMetrics, wallById, wallLength } from "./plan";
import type { Plan, Point, RoomMetrics, Wall } from "./types";

/** Interior width and depth cannot shrink below this while dragging. */
export const MIN_ROOM_MM = 300;
/** Finger and Pencil hit radius. The drawn mark is smaller. */
export const HANDLE_HIT_PX = 22;

export type RoomHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

const CORNERS: RoomHandle[] = ["nw", "ne", "se", "sw"];

/**
 * Each room owns its four walls. An adjoining room keeps its own walls, so
 * dragging one room does not resize its neighbour. A wall id that really is
 * shared would move with this room, and the neighbour's outline would follow
 * that one wall.
 */
export function resizeRoom(plan: Plan, roomId: string, handle: RoomHandle, at: Point, grid: number): Plan {
  const room = roomById(plan, roomId);
  const metrics = room && roomMetrics(plan, room);
  if (!room || !metrics) return plan;
  const nextRect = resizedInterior(metrics, handle, at, grid);
  if (
    Math.abs(nextRect.x - metrics.x) < 0.5 &&
    Math.abs(nextRect.y - metrics.y) < 0.5 &&
    Math.abs(nextRect.width - metrics.width) < 0.5 &&
    Math.abs(nextRect.depth - metrics.depth) < 0.5
  ) {
    return plan;
  }

  const next = clonePlan(plan);
  const target = roomById(next, roomId);
  if (!target) return plan;
  const before = {
    bottom: snapshot(wallById(plan, room.wallIds[0])!),
    right: snapshot(wallById(plan, room.wallIds[1])!),
    top: snapshot(wallById(plan, room.wallIds[2])!),
    left: snapshot(wallById(plan, room.wallIds[3])!),
  };
  const walls = {
    bottom: wallById(next, target.wallIds[0])!,
    right: wallById(next, target.wallIds[1])!,
    top: wallById(next, target.wallIds[2])!,
    left: wallById(next, target.wallIds[3])!,
  };
  placeWalls(walls, nextRect);
  const ids = new Set(target.wallIds);
  for (const opening of next.openings) {
    if (!ids.has(opening.wallId)) continue;
    const name = wallName(target.wallIds, opening.wallId);
    if (!name) continue;
    const shifted = shiftOffset(before[name], walls[name], opening.offset);
    const clamped = clampOpening(walls[name], { ...opening, offset: shifted });
    opening.offset = clamped.offset;
    opening.width = clamped.width;
    opening.pocket = clamped.pocket;
  }
  for (const fixture of next.fixtures) {
    if (fixture.locked) continue;
    if (fixture.wallId && ids.has(fixture.wallId)) {
      fixture.wallId = null;
      fixture.along = null;
    }
    if (!inside(fixture, metrics, metrics.thickness)) continue;
    if (inside(fixture, nextRect, Math.max(walls.left.thickness, walls.bottom.thickness))) continue;
    const pad = Math.min(80, nextRect.width / 2 - 1, nextRect.depth / 2 - 1);
    fixture.x = Math.min(nextRect.x + nextRect.width - pad, Math.max(nextRect.x + pad, fixture.x));
    fixture.y = Math.min(nextRect.y + nextRect.depth - pad, Math.max(nextRect.y + pad, fixture.y));
  }
  return next;
}

export function roomHandlePoints(metrics: RoomMetrics): { handle: RoomHandle; x: number; y: number }[] {
  const right = metrics.x + metrics.width;
  const top = metrics.y + metrics.depth;
  const midX = metrics.x + metrics.width / 2;
  const midY = metrics.y + metrics.depth / 2;
  return [
    { handle: "sw", x: metrics.x, y: metrics.y },
    { handle: "se", x: right, y: metrics.y },
    { handle: "ne", x: right, y: top },
    { handle: "nw", x: metrics.x, y: top },
    { handle: "s", x: midX, y: metrics.y },
    { handle: "e", x: right, y: midY },
    { handle: "n", x: midX, y: top },
    { handle: "w", x: metrics.x, y: midY },
  ];
}

export function hitRoomHandle(metrics: RoomMetrics, screen: Point, toScreen: (point: Point) => Point): RoomHandle | null {
  const hits = roomHandlePoints(metrics).map((item) => ({ ...item, screen: toScreen(item) }));
  const corners = hits.filter((item) => CORNERS.includes(item.handle));
  const edges = hits.filter((item) => !CORNERS.includes(item.handle));
  for (const item of [...corners, ...edges]) {
    if (Math.hypot(item.screen.x - screen.x, item.screen.y - screen.y) <= HANDLE_HIT_PX) return item.handle;
  }
  return null;
}

function resizedInterior(metrics: RoomMetrics, handle: RoomHandle, at: Point, grid: number): RoomMetrics {
  let left = metrics.x;
  let right = metrics.x + metrics.width;
  let bottom = metrics.y;
  let top = metrics.y + metrics.depth;
  const x = snapScalar(at.x, grid);
  const y = snapScalar(at.y, grid);
  if (handle === "e" || handle === "ne" || handle === "se") right = x;
  if (handle === "w" || handle === "nw" || handle === "sw") left = x;
  if (handle === "n" || handle === "ne" || handle === "nw") top = y;
  if (handle === "s" || handle === "se" || handle === "sw") bottom = y;
  if (right - left < MIN_ROOM_MM) {
    if (handle === "w" || handle === "nw" || handle === "sw") left = right - MIN_ROOM_MM;
    else right = left + MIN_ROOM_MM;
  }
  if (top - bottom < MIN_ROOM_MM) {
    if (handle === "s" || handle === "se" || handle === "sw") bottom = top - MIN_ROOM_MM;
    else top = bottom + MIN_ROOM_MM;
  }
  return { ...metrics, x: left, y: bottom, width: right - left, depth: top - bottom };
}

function placeWalls(
  walls: { bottom: Wall; right: Wall; top: Wall; left: Wall },
  rect: { x: number; y: number; width: number; depth: number },
): void {
  const leftX = rect.x - walls.left.thickness / 2;
  const rightX = rect.x + rect.width + walls.right.thickness / 2;
  const bottomY = rect.y - walls.bottom.thickness / 2;
  const topY = rect.y + rect.depth + walls.top.thickness / 2;
  walls.left.a = { x: leftX, y: bottomY };
  walls.left.b = { x: leftX, y: topY };
  walls.right.a = { x: rightX, y: bottomY };
  walls.right.b = { x: rightX, y: topY };
  walls.top.a = { x: leftX, y: topY };
  walls.top.b = { x: rightX, y: topY };
  walls.bottom.a = { x: leftX, y: bottomY };
  walls.bottom.b = { x: rightX, y: bottomY };
}

function snapshot(wall: Wall): Wall {
  return { ...wall, a: { ...wall.a }, b: { ...wall.b } };
}

function wallName(ids: readonly string[], id: string): "bottom" | "right" | "top" | "left" | null {
  const index = ids.indexOf(id);
  return (["bottom", "right", "top", "left"] as const)[index] ?? null;
}

/** Keep the opening's distance from the end of the wall that did not move. */
function shiftOffset(before: Wall, after: Wall, offset: number): number {
  const oldLen = wallLength(before);
  const newLen = wallLength(after);
  const aFixed = Math.hypot(before.a.x - after.a.x, before.a.y - after.a.y) < 0.5;
  const bFixed = Math.hypot(before.b.x - after.b.x, before.b.y - after.b.y) < 0.5;
  if (bFixed && !aFixed) return newLen - (oldLen - offset);
  return offset;
}

function inside(point: Point, rect: { x: number; y: number; width: number; depth: number }, slop: number): boolean {
  return point.x >= rect.x - slop && point.x <= rect.x + rect.width + slop && point.y >= rect.y - slop && point.y <= rect.y + rect.depth + slop;
}
