/**
 * iPad check of the job name in the header and locking a bath so a window can be selected.
 * Example data only.
 */
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const PORT = 4184;
const BASE = `http://127.0.0.1:${PORT}/site-sketch/`;
const shots = "/opt/cursor/artifacts/name-lock";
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
    acceptDownloads: true,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.locator("#drive-connect").click();
  await page.waitForTimeout(1500);
  const connectErrors = errors.filter((line) => !/google|gsi|accounts\.google|Failed to load resource/i.test(line));
  assert(connectErrors.length === 0, `console errors on connect: ${connectErrors.join(" | ")}`);

  await page.getByRole("button", { name: "New sketch" }).click();
  await page.locator("#choose-private").click();
  await page.waitForSelector("#screen-editor:not([hidden])");
  await page.locator("#job").click();
  await page.locator('#form-fields input[name="project"]').fill("Sample bathroom");
  await page.locator("#form-ok").click();
  await page.waitForFunction(() => document.querySelector("#project-name")?.textContent === "Sample bathroom");
  await page.screenshot({ path: `${shots}/01-header-job-name.png` });

  await page.locator("#back").click();
  await page.waitForSelector("#screen-list:not([hidden])");
  assert((await page.locator(".project-name").first().textContent()) === "Sample bathroom", "list name");
  await page.reload({ waitUntil: "networkidle" });
  await page.locator(".project-open").first().click();
  await page.waitForFunction(() => document.querySelector("#project-name")?.textContent === "Sample bathroom");

  await pen(page, await worldToClient(page, { x: -200, y: -150 }), await worldToClient(page, { x: 500, y: 350 }));
  await page.locator('[data-kind="room-depth"]').first().click();
  await page.locator("#dim-input").fill("2100");
  await page.locator("#dim-ok").click();
  await page.locator('[data-kind="room-width"]').first().click();
  await page.locator("#dim-input").fill("2400");
  await page.locator("#dim-ok").click();
  await page.getByRole("button", { name: "Fit" }).click();

  let plan = await readPlan(page);
  let box = metrics(plan);
  await page.locator(".tool[data-tool='fixture']").click();
  await page.locator(".fixture-tile[aria-label='Bath']").click();
  await page.locator(".size-card[aria-label='Bath 1675']").click();
  const bathAt = { x: box.x + 500, y: box.y + box.depth / 2 };
  await pen(page, await worldToClient(page, bathAt));
  await page.locator(".tool[data-tool='window']").click();
  const windowAt = { x: box.x + 20, y: box.y + box.depth / 2 };
  await pen(page, await worldToClient(page, windowAt));
  plan = await readPlan(page);
  assert(plan.openings.some((item) => item.kind === "window"), "window missing");
  assert(plan.fixtures.some((item) => item.kind === "bath"), "bath missing");

  await page.locator(".tool[data-tool='select']").click();
  await tap(page, await worldToClient(page, bathAt));
  await page.locator("#lock-item").click();
  plan = await readPlan(page);
  assert(plan.fixtures.find((item) => item.kind === "bath").locked === true, "bath not locked");
  await page.waitForSelector(".lock-badge");
  await tap(page, await worldToClient(page, windowAt));
  await page.waitForSelector("#inspector:not([hidden])");
  assert(await page.getByRole("button", { name: /Sill/ }).count() === 1, "window properties did not open");
  await page.screenshot({ path: `${shots}/02-window-selected-bath-locked.png` });

  await page.locator(".lock-badge").click();
  await page.locator("#unlock-item").click();
  plan = await readPlan(page);
  assert(plan.fixtures.every((item) => item.locked === false), "badge unlock failed");
  await tap(page, await worldToClient(page, bathAt));
  await page.locator("#lock-item").click();
  await page.locator("#unlock-all").click();
  plan = await readPlan(page);
  assert(plan.fixtures.every((item) => item.locked === false) && plan.openings.every((item) => item.locked === false), "unlock all failed");

  await tap(page, await worldToClient(page, bathAt));
  await page.locator("#lock-item").click();
  await page.waitForFunction(() => document.querySelector("#save-state")?.textContent === "Saved");
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForFunction(() => document.querySelector("#project-name")?.textContent === "Sample bathroom");
  plan = await readPlan(page);
  assert(plan.fixtures.find((item) => item.kind === "bath").locked === true, "lock did not persist");
  await page.locator(".tool[data-tool='select']").click();
  await page.waitForSelector(".lock-badge");

  const pdfDownload = page.waitForEvent("download");
  await page.locator("#export-pdf").click();
  const pdf = await pdfDownload;
  await pdf.saveAs(`${shots}/sample-plan.pdf`);

  await page.setViewportSize({ width: 820, height: 1180 });
  await page.screenshot({ path: `${shots}/03-portrait-header.png` });
  console.log("Name and lock checks passed.");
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
  await page.waitForFunction(() => document.querySelector("#plan-summary")?.dataset.plan);
  return page.evaluate(() => JSON.parse(document.querySelector("#plan-summary").dataset.plan));
}

function metrics(plan) {
  const room = plan.rooms[0];
  const byId = Object.fromEntries(plan.walls.map((wall) => [wall.id, wall]));
  const [bottom, right, top, left] = room.wallIds.map((id) => byId[id]);
  return {
    x: left.a.x + left.thickness / 2,
    y: bottom.a.y + bottom.thickness / 2,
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

async function fire(page, type, point, pointerType, pointerId) {
  await page.evaluate(({ type, point, pointerType, pointerId }) => {
    const canvas = document.querySelector("canvas");
    const buttons = type === "pointerup" ? 0 : 1;
    canvas.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerType, pointerId, clientX: point.x, clientY: point.y, button: 0, buttons, isPrimary: true,
    }));
  }, { type, point, pointerType, pointerId });
}

async function pen(page, from, to = from) {
  await fire(page, "pointerdown", from, "pen", 5);
  await fire(page, "pointermove", to, "pen", 5);
  await fire(page, "pointerup", to, "pen", 5);
}

async function tap(page, point) {
  await fire(page, "pointerdown", point, "touch", 8);
  await fire(page, "pointerup", point, "touch", 8);
}
