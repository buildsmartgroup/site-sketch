import { describe, expect, it } from "vitest";
import { fixtureLibrary, makeFixture, paletteFor, variantDetail } from "../src/fixtures";
import { addFixture, sanitizePlan, setPlanJobType } from "../src/plan";
import { emptyPlan } from "../src/types";

describe("job type", () => {
  it("defaults old plans and imported JSON to ndis", () => {
    expect(emptyPlan().jobType).toBe("ndis");
    const legacy = sanitizePlan({
      version: 1,
      units: "mm",
      walls: [{ id: "w", a: { x: 0, y: 0 }, b: { x: 1000, y: 0 }, thickness: 90 }],
      rooms: [],
    });
    expect(legacy.jobType).toBe("ndis");
    const imported = sanitizePlan({
      version: 2,
      units: "mm",
      walls: [],
      rooms: [],
      openings: [],
      fixtures: [{ id: "old", kind: "toilet", x: 0, y: 0, rotation: 0, width: 360, depth: 700, affl: 460, height: 0, diameter: 0, clearance: true, origin: "existing", removal: "keep", wallId: null, along: null, side: 1 }],
      meta: { client: "", address: "", drawnBy: "", date: "", revision: "A", project: "", notes: "" },
    });
    expect(imported.jobType).toBe("ndis");
    expect(imported.fixtures[0]).toMatchObject({ screen: false, hob: false, clearance: true });
    expect(sanitizePlan({ version: 2, units: "mm", jobType: "private", walls: [], rooms: [] }).jobType).toBe("private");
  });

  it("keeps placed fixtures when the job type changes", () => {
    const fixture = makeFixture("toilet-cc", { id: "wc", x: 10, y: 20, origin: "new" });
    const plan = setPlanJobType(addFixture({ ...emptyPlan(), jobType: "private" }, fixture), "ndis");
    expect(plan.jobType).toBe("ndis");
    expect(plan.fixtures).toHaveLength(1);
    expect(plan.fixtures[0]).toMatchObject({ id: "wc", kind: "toilet-cc", x: 10, width: 450, affl: 400 });
    expect(setPlanJobType(plan, "ndis")).toBe(plan);
  });

  it("filters one catalogue without dropping NDIS items from a private plan's library", () => {
    expect(paletteFor("ndis").primary.map((item) => item.label)).toEqual([
      "Toilet",
      "Basin",
      "Vanity",
      "Shower",
      "Bath",
      "Grab",
      "L grab",
      "Curtain",
      "Niche",
      "Mirror",
      "GPO",
      "Switch",
      "Exhaust",
      "Light",
      "Turn 1540",
      "Turn 2070",
    ]);
    expect(paletteFor("ndis").accessibility).toEqual([]);
    const privateLabels = paletteFor("private").primary.map((item) => item.label);
    expect(privateLabels).toEqual([
      "Close-coupled",
      "Wall-hung WC",
      "Vanity 600",
      "Vanity 750",
      "Vanity 900",
      "Vanity 1200",
      "Basin",
      "Shower",
      "Bath 1525",
      "Bath 1675",
      "Freestanding",
      "Towel rail",
      "Double towel",
      "Heated rail",
      "Robe hook",
      "Roll holder",
      "Door 820",
      "Cavity slider",
      "Mirror",
      "Niche",
      "GPO",
      "Switch",
      "Exhaust",
    ]);
    expect(privateLabels).not.toContain("Grab");
    expect(paletteFor("private").accessibility.map((item) => item.label)).toEqual([
      "Toilet",
      "Shower",
      "Bath",
      "Grab",
      "L grab",
      "Curtain",
      "Light",
      "Turn 1540",
      "Turn 2070",
    ]);
    const shower = paletteFor("private").primary.find((item) => item.label === "Shower");
    expect(shower).toMatchObject({ kind: "shower", width: 900, depth: 900, screen: true });
    expect(paletteFor("private").primary.find((item) => item.label === "Vanity 1200")?.width).toBe(1200);
  });

  it("groups sizes under categories and keeps NDIS items in the accessibility section", () => {
    const privateLibrary = fixtureLibrary("private");
    const toilet = privateLibrary.groups.flatMap((group) => group.categories).find((category) => category.id === "toilet");
    expect(toilet?.items.map((item) => item.label)).toEqual(["Close-coupled", "Wall-hung WC"]);
    expect(variantDetail(toilet!.items[0])).toContain("450 × 670");
    expect(variantDetail(toilet!.items[0])).toContain("400 AFFL");
    const access = privateLibrary.accessibility.flatMap((group) => group.categories.flatMap((category) => category.items.map((item) => item.label)));
    expect(access).toContain("Grab");
    expect(access).not.toContain("Close-coupled");
    const ndisLabels = fixtureLibrary("ndis").groups.flatMap((group) => group.categories.flatMap((category) => category.items.map((item) => item.label)));
    expect(ndisLabels).toContain("Toilet");
    expect(ndisLabels).not.toContain("Close-coupled");
    expect(privateLibrary.groups.map((group) => group.heading)).toEqual([
      "Sanitary",
      "Doors & windows",
      "Rails & accessibility",
      "Cabinetry & storage",
      "Electrical, vent & heating",
    ]);
  });
});
