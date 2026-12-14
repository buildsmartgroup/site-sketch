/**
 * iPad check of dragging a room corner/edge. Example data only.
 */
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const PORT = 4183;
const BASE = `http://127.0.0.1:${PORT}/site-sketch/`;
const shots = "/opt/cursor/artifacts/room-resize";
mkdirSync(shots, { recursive: true });

const preview = spawn(
  process.execPath,
  ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"],
  { stdio: "inherit" },
);

let browser;
try {
  await waitFor(BASE);
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1024, height: 768 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "New sketch" }).click();
  await page.locator("#choose-private").click();
  await page.waitForSelector("#screen-editor:not([hidden]) canvas");

  await pen(page, await worldToClient(page, { x: -200, y: -150 }), await worldToClient(page, { x: 600, y: 400 }));
  await page.locator('[data-kind="room-depth"]').first().click();
  await page.locator("#dim-input").fill("2100");
  await page.locator("#dim-ok").click();
  await page.locator('[data-kind="room-width"]').first().click();
  await page.locator("#dim-input").fill("2400");
  await page.locator("#dim-ok").click();
  await page.getByRole("button", { name: "Fit" }).click();

  let plan = await readPlan(page);
  let box = metrics(plan);
  const bottomWall = plan.rooms[0].wallIds[0];
  await page.locator(".tool[data-tool='door']").click();
  await pen(page, await worldToClient(page, { x: box.x + box.width * 0.35, y: box.y }));
  plan = await readPlan(page);
  const door = plan.openings[0];
  assert(door && door.wallId === bottomWall, "door was not placed on the bottom wall");
  const beforeOffset = door.offset;
  const beforeDepth = metrics(plan).depth;

  await page.locator(".tool[data-tool='select']").click();
  box = metrics(plan);
  await pen(page, await worldToClient(page, { x: box.x + box.width / 2, y: box.y + box.depth / 2 }));
  await page.waitForSelector("[data-handle='s']");
  const handles = await page.locator(".room-handle").count();
  assert(handles === 8, `expected 8 handles, saw ${handles}`);
  await page.screenshot({ path: `${shots}/01-handles.png` });

  const handle = await page.locator("[data-handle='s']").boundingBox();
  const from = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
  const to = { x: from.x, y: from.y + 80 };
  await pointer(page, "pointerdown", from, "touch", 7);
  await pointer(page, "pointermove", to, "touch", 7);
  await page.screenshot({ path: `${shots}/02-mid-drag.png` });
  const live = await page.locator("#live-readout").textContent();
  assert((live ?? "").includes("×"), `live size missing: ${live}`);
  await pointer(page, "pointerup", to, "touch", 7);

  plan = await readPlan(page);
  const after = metrics(plan);
  assert(after.depth > beforeDepth + 50, `depth did not grow (${beforeDepth} -> ${after.depth})`);
  assert(Math.abs(after.width - box.width) < 2, "width changed while dragging the bottom edge");
  const movedDoor = plan.openings[0];
  assert(movedDoor.wallId === bottomWall, "door left the moved wall");
  assert(Math.abs(movedDoor.offset - beforeOffset) < 2, "door did not keep its offset from the fixed end");
  await page.screenshot({ path: `${shots}/03-resized.png` });
  console.log("Room resize check passed.");
} finally {
  await browser?.close();
  preview.kill("SIGTERM");
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function waitFor(url) {
  const deadline = Date.now() + 20000;
  return (async () => {
    while (Date.now() < deadline) {
      try {
        if ((await fetch(url)).ok) return;
      } catch {
        // still booting
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(`No response from ${url}`);
  })();
}

async function readPlan(page) {
  return page.evaluate(() => JSON.parse(document.querySelector("#plan-summary").dataset.plan));
}

function metrics(plan) {
  const room = plan.rooms[0];
  const byId = Object.fromEntries(plan.walls.map((wall) => [wall.id, wall]));
  const [bottom, right, top, left] = room.wallIds.map((id) => byId[id]);
  const x = left.a.x + left.thickness / 2;
  const y = bottom.a.y + bottom.thickness / 2;
  return {
    x,
    y,
    width: right.a.x - left.a.x - (left.thickness + right.thickness) / 2,
    depth: top.a.y - bottom.a.y - (bottom.thickness + top.thickness) / 2,
  };
}

async function worldToClient(page, world) {
  return page.evaluate((point) => {
    const stage = document.querySelector("#stage");
    const rect = stage.getBoundingClientRect();
    const px = Number(stage.dataset.pxPerMm);
    return {
      x: rect.left + (point.x - Number(stage.dataset.originX)) * px,
      y: rect.top + (Number(stage.dataset.originY) - point.y) * px,
    };
  }, world);
}

async function pointer(page, type, point, pointerType = "pen", pointerId = 5) {
  await page.evaluate(({ type, point, pointerType, pointerId }) => {
    const canvas = document.querySelector("canvas");
    const buttons = type === "pointerup" ? 0 : 1;
    canvas.dispatchEvent(new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerType,
      pointerId,
      clientX: point.x,
      clientY: point.y,
      button: 0,
      buttons,
      isPrimary: true,
    }));
  }, { type, point, pointerType, pointerId });
}

async function pen(page, from, to = from) {
  await pointer(page, "pointerdown", from);
  await pointer(page, "pointermove", to);
  await pointer(page, "pointerup", to);
}
