/**
 * iPad check that a selected room offers Room details and that ceiling height
 * updates the CH label. Example data only.
 */
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const PORT = 4179;
const BASE = `http://127.0.0.1:${PORT}/site-sketch/`;
const shots = "/opt/cursor/artifacts/room-details";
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
    viewport: { width: 1180, height: 820 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
    userAgent:
      "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  });
  const page = await context.newPage();
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "New sketch" }).click();
  await page.locator("#choose-ndis").click();
  await page.waitForSelector("#screen-editor:not([hidden]) canvas");

  await pen(page, await worldToClient(page, { x: -200, y: -150 }), await worldToClient(page, { x: 500, y: 300 }));
  await page.locator('[data-kind="room-depth"]').first().click();
  await page.locator("#dim-input").fill("2100");
  await page.locator("#dim-ok").click();
  await page.locator('[data-kind="room-width"]').first().click();
  await page.locator("#dim-input").fill("2400");
  await page.locator("#dim-ok").click();
  await page.getByRole("button", { name: "Fit" }).click();

  const plan = await readPlan(page);
  const box = metrics(plan);
  await page.locator(".tool[data-tool='select']").click();
  const center = await worldToClient(page, { x: box.x + box.width / 2, y: box.y + box.depth / 2 });
  await pen(page, center, center);
  await page.getByRole("button", { name: "Room details" }).click();
  await page.waitForSelector("#form-layer:not([hidden])");
  const title = await page.locator("#form-title").textContent();
  assert(title === "Room details", `form title was ${title}`);
  const labels = await page.locator("#form-fields label").allTextContents();
  assert(labels.some((label) => label.includes("Room name")), "room name field missing");
  assert(labels.some((label) => label.includes("Ceiling height mm")), "ceiling field missing");
  await page.locator('#form-fields input[name="ceiling"]').fill("2700");
  await page.locator("#form-ok").click();
  await page.waitForFunction(() => (document.querySelector(".room-label")?.textContent ?? "").includes("CH 2700"));
  const saved = await readPlan(page);
  assert(saved.rooms[0].ceiling === 2700, "ceiling was not stored");
  await page.screenshot({ path: `${shots}/room-details-ceiling.png` });
  console.log("Room details check passed.");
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
        const response = await fetch(url);
        if (response.ok) return;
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

async function pen(page, from, to = from) {
  await page.evaluate(({ from, to }) => {
    const canvas = document.querySelector("canvas");
    const fire = (type, x, y, buttons) => canvas.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerType: "pen", pointerId: 5, clientX: x, clientY: y, button: 0, buttons, pressure: 0.5, isPrimary: true,
    }));
    fire("pointerdown", from.x, from.y, 1);
    fire("pointermove", to.x, to.y, 1);
    fire("pointerup", to.x, to.y, 0);
  }, { from, to });
}
