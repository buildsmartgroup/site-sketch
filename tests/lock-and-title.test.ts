import { describe, expect, it } from "vitest";
import { makeFixture } from "../src/fixtures";
import { addFixture, addOpening, addRoom, hitTestScene, sanitizePlan, setItemLocked, sketchTitle, unlockAll } from "../src/plan";
import { emptyPlan, type Opening, type Plan } from "../src/types";

const ids = { room: "room-1", bottom: "bottom", right: "right", top: "top", left: "left" };

function room(): Plan {
  return addRoom(emptyPlan(), { x: 0, y: 0, width: 3000, depth: 2000 }, 90, ids);
}

const windowOpening: Opening = {
  id: "win",
  wallId: "left",
  kind: "window",
  offset: 1000,
  width: 900,
  pocket: 0,
  hand: "start",
  side: 1,
  sill: 1000,
  head: 2100,
  origin: "existing",
  removal: "keep",
  locked: false,
};

describe("sketch title", () => {
  it("uses the job name, then the room name, then Untitled sketch", () => {
    expect(sketchTitle(emptyPlan())).toBe("Untitled sketch");
    const namedRoom = room();
    namedRoom.rooms[0].name = "BATH";
    expect(sketchTitle(namedRoom)).toBe("BATH");
    namedRoom.meta.project = "  Sample bathroom  ";
    expect(sketchTitle(namedRoom)).toBe("Sample bathroom");
  });
});

describe("lock", () => {
  it("loads old sketches with nothing locked", () => {
    const plan = sanitizePlan({
      version: 2,
      units: "mm",
      walls: [{ id: "w", a: { x: 0, y: 0 }, b: { x: 2000, y: 0 }, thickness: 90, origin: "existing", removal: "keep" }],
      rooms: [],
      openings: [{
        id: "door",
        wallId: "w",
        kind: "hinged",
        offset: 800,
        width: 820,
        pocket: 0,
        hand: "start",
        side: 1,
        sill: 0,
        head: 2040,
        origin: "existing",
        removal: "keep",
      }],
      fixtures: [{
        id: "bath",
        kind: "bath",
        x: 400,
        y: 400,
        rotation: 0,
        width: 1675,
        depth: 760,
        affl: 0,
        height: 0,
        diameter: 0,
        clearance: false,
        origin: "existing",
        removal: "keep",
        wallId: null,
        along: null,
        side: 1,
      }],
      meta: { client: "", address: "", drawnBy: "", date: "", revision: "A", project: "", notes: "" },
    });
    expect(plan.openings[0].locked).toBe(false);
    expect(plan.fixtures[0].locked).toBe(false);
    const locked = setItemLocked(plan, "fixture", "bath", true);
    expect(locked.fixtures[0].locked).toBe(true);
    expect(unlockAll(locked).fixtures[0].locked).toBe(false);
    expect(unlockAll(locked).openings[0].locked).toBe(false);
  });

  it("prefers a window over a larger bath when they overlap, and ignores a lock", () => {
    let plan = addOpening(room(), windowOpening);
    plan = addFixture(plan, makeFixture("bath", { id: "bath", x: 200, y: 1000, origin: "existing", width: 1700, depth: 800 }));
    const tap = { x: 0, y: 1000 };
    expect(hitTestScene(plan, tap, 1, "existing")).toMatchObject({ kind: "opening", id: "win" });
    plan = setItemLocked(plan, "opening", "win", true);
    expect(hitTestScene(plan, tap, 1, "existing")).toMatchObject({ kind: "fixture", id: "bath" });
    plan = setItemLocked(plan, "fixture", "bath", true);
    expect(hitTestScene(plan, tap, 1, "existing").kind).not.toBe("fixture");
    expect(hitTestScene(plan, tap, 1, "existing").kind).not.toBe("opening");
  });
});
