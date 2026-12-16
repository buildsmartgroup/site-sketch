import { describe, expect, it } from "vitest";
import { addFixture, addOpening, addRoom, roomMetrics, wallById } from "../src/plan";
import { resizeRoom } from "../src/room-resize";
import { makeFixture } from "../src/fixtures";
import { emptyPlan, type Plan } from "../src/types";

const ids = {
  room: "room-1",
  bottom: "bottom",
  right: "right",
  top: "top",
  left: "left",
};

function roomPlan(): Plan {
  return addRoom(emptyPlan(), { x: 0, y: 0, width: 3000, depth: 2000 }, 90, ids);
}

describe("room drag resize", () => {
  it("moves only the dragged edge and snaps it", () => {
    const next = resizeRoom(roomPlan(), "room-1", "e", { x: 3604, y: 1000 }, 50);
    const metrics = roomMetrics(next, next.rooms[0])!;
    expect(metrics.x).toBeCloseTo(0);
    expect(metrics.y).toBeCloseTo(0);
    expect(metrics.depth).toBeCloseTo(2000);
    expect(metrics.width).toBeCloseTo(3600);
  });

  it("keeps the opposite corner fixed when a corner is dragged", () => {
    const next = resizeRoom(roomPlan(), "room-1", "se", { x: 2404, y: -196 }, 10);
    const metrics = roomMetrics(next, next.rooms[0])!;
    expect(metrics.x).toBeCloseTo(0);
    expect(metrics.y).toBeCloseTo(-200);
    expect(metrics.width).toBeCloseTo(2400);
    expect(metrics.depth).toBeCloseTo(2200);
    expect(metrics.x + metrics.width).toBeCloseTo(2400);
    expect(metrics.y + metrics.depth).toBeCloseTo(2000);
  });

  it("refuses to shrink below 300 mm", () => {
    const next = resizeRoom(roomPlan(), "room-1", "w", { x: 2900, y: 1000 }, 10);
    const metrics = roomMetrics(next, next.rooms[0])!;
    expect(metrics.width).toBeCloseTo(300);
    expect(metrics.x + metrics.width).toBeCloseTo(3000);
    expect(metrics.depth).toBeCloseTo(2000);
  });

  it("keeps an opening's distance from the fixed end and clamps it onto the wall", () => {
    const withDoor = addOpening(roomPlan(), {
      id: "door",
      wallId: "bottom",
      kind: "hinged",
      offset: 1000,
      width: 820,
      pocket: 0,
      hand: "start",
      side: 1,
      sill: 0,
      head: 2040,
      origin: "existing",
      removal: "remove",
      locked: false,
    });
    const marked = withDoor.walls.find((wall) => wall.id === "bottom")!;
    marked.removal = "remove";
    marked.origin = "new";
    const next = resizeRoom(withDoor, "room-1", "w", { x: 500, y: 40 }, 10);
    const door = next.openings[0];
    const bottom = wallById(next, "bottom")!;
    expect(door.wallId).toBe("bottom");
    expect(door.removal).toBe("remove");
    expect(wallById(next, "bottom")).toMatchObject({ removal: "remove", origin: "new" });
    expect(door.offset).toBeCloseTo(500);
    expect(door.offset).toBeGreaterThan(door.width / 2);
    expect(door.offset).toBeLessThan(bottom.b.x - bottom.a.x);
    const right = wallById(next, "right")!;
    expect(right.a.x).toBeCloseTo(wallById(withDoor, "right")!.a.x);
  });

  it("leaves fixtures where they are and nudges one back inside", () => {
    let plan = roomPlan();
    plan = addFixture(plan, makeFixture("basin", { id: "in", x: 1500, y: 1000, origin: "existing" }));
    plan = addFixture(plan, makeFixture("basin", { id: "out", x: 2800, y: 1000, origin: "new" }));
    const next = resizeRoom(plan, "room-1", "e", { x: 2500, y: 1000 }, 10);
    const inside = next.fixtures.find((fixture) => fixture.id === "in")!;
    const outside = next.fixtures.find((fixture) => fixture.id === "out")!;
    expect(inside.x).toBeCloseTo(1500);
    expect(inside.y).toBeCloseTo(1000);
    expect(inside.origin).toBe("existing");
    expect(outside.x).toBeLessThanOrEqual(2500);
    expect(outside.x).toBeGreaterThan(0);
    expect(outside.origin).toBe("new");
    expect(next.walls.every((wall) => wall.removal === "keep")).toBe(true);
  });

  it("does not resize an adjoining room", () => {
    const neighbour = {
      room: "room-2",
      bottom: "b2",
      right: "r2",
      top: "t2",
      left: "l2",
    };
    const plan = addRoom(roomPlan(), { x: 4000, y: 0, width: 1800, depth: 1800 }, 90, neighbour);
    const next = resizeRoom(plan, "room-1", "e", { x: 3600, y: 900 }, 10);
    expect(roomMetrics(next, next.rooms[1])).toMatchObject({ x: 4000, y: 0, width: 1800, depth: 1800 });
  });
});
