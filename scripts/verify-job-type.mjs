/**
 * iPad-sized check of NDIS and Private job types, exports, and offline reload.
 * Example data only.
 */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright";

const PORT = 4177;
const BASE = `http://127.0.0.1:${PORT}/site-sketch/`;
const shots = "/opt/cursor/artifacts/job-type";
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
    viewport: { width: 1194, height: 834 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
    acceptDownloads: true,
    userAgent:
      "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  });
  const page = await context.newPage();
  await page.goto(BASE, { waitUntil: "networkidle" });

  await page.getByRole("button", { name: "New sketch" }).click();
  await page.locator("#choose-ndis").click();
  await page.waitForSelector("#screen-editor:not([hidden])");
  assert((await page.locator("#job-type").textContent()) === "NDIS", "header is not NDIS");
  await page.locator('[data-tool="fixture"]').click();
  await page.waitForSelector("#palette-main button");
  assert(await page.locator("#palette-main").getByRole("button", { name: "Toilet", exact: true }).count() === 1, "NDIS toilet missing");
  assert(await page.locator("#palette-main").getByRole("button", { name: "Close-coupled" }).count() === 0, "private fixture leaked into NDIS");
  assert(await page.locator("#palette-ndis").isHidden(), "NDIS plan should not show the accessibility disclosure");

  await page.locator("#back").click();
  await page.getByRole("button", { name: "New sketch" }).click();
  await page.locator("#choose-private").click();
  await page.waitForFunction(() => document.querySelector("#job-type")?.textContent === "Private");
  await page.locator('[data-tool="fixture"]').click();
  await page.waitForSelector("#palette-main button");
  await page.screenshot({ path: `${shots}/01-private-library.png` });
  await page.locator("#palette-ndis").click();
  await page.waitForSelector("#palette-extra:not([hidden])");
  assert(await page.locator("#palette-extra").getByRole("button", { name: "Grab", exact: true }).count() === 1, "NDIS grab missing from the extra section");
  await page.screenshot({ path: `${shots}/02-private-library-ndis-section.png` });

  await page.locator('[data-tool="room"]').click();
  await pen(page, await worldToClient(page, { x: -200, y: -150 }), await worldToClient(page, { x: 500, y: 300 }));
  await page.locator('[data-kind="room-depth"]').first().click();
  await page.locator("#dim-input").fill("2100");
  await page.locator("#dim-ok").click();
  await page.locator('[data-kind="room-width"]').first().click();
  await page.locator("#dim-input").fill("2400");
  await page.locator("#dim-ok").click();
  await page.getByRole("button", { name: "Fit" }).click();

  let plan = await readPlan(page);
  let box = metrics(plan);
  await page.locator('[data-tool="fixture"]').click();
  await page.locator("#palette-main").getByRole("button", { name: "Vanity", exact: true }).click();
  await page.locator("#palette-main").getByRole("button", { name: "Vanity 900", exact: true }).click();
  await pen(page, await worldToClient(page, { x: box.x + 700, y: box.y + 40 }));
  await page.locator(".fixture-back").click();
  await page.locator("#palette-main").getByRole("button", { name: "Shower", exact: true }).click();
  await pen(page, await worldToClient(page, { x: box.x + box.width * 0.7, y: box.y + box.depth * 0.65 }));
  await page.getByRole("button", { name: "Hob", exact: true }).click();
  await page.locator("#palette-main").getByRole("button", { name: "Bath", exact: true }).click();
  await page.locator("#palette-main").getByRole("button", { name: "Bath 1675", exact: true }).click();
  await pen(page, await worldToClient(page, { x: box.x + 900, y: box.y + box.depth * 0.45 }));
  await page.locator(".fixture-back").click();
  await page.locator("#palette-main").getByRole("button", { name: "Towel rail", exact: true }).click();
  await page.locator("#palette-main").getByRole("button", { name: "Towel rail", exact: true }).click();
  await pen(page, await worldToClient(page, { x: box.x + box.width - 30, y: box.y + 500 }));
  await page.locator(".fixture-back").click();
  await page.locator("#palette-main").getByRole("button", { name: "Niche", exact: true }).click();
  await pen(page, await worldToClient(page, { x: box.x + 500, y: box.y + box.depth - 25 }));

  plan = await readPlan(page);
  const before = plan.fixtures.length;
  assert(before >= 5, `expected several fixtures, got ${before}`);
  assert(plan.jobType === "private", "plan is not private");
  assert(plan.fixtures.some((item) => item.kind === "vanity" && item.width === 900 && item.affl === 850), "vanity");
  assert(plan.fixtures.some((item) => item.kind === "shower" && item.screen === true && item.hob === true && item.width === 900), "shower screen and hob");
  assert(plan.fixtures.some((item) => item.kind === "bath" && item.width === 1675 && item.depth === 750), "built-in bath");
  assert(plan.fixtures.some((item) => item.kind === "towel" && item.affl === 900), "towel rail height");
  assert(plan.fixtures.some((item) => item.kind === "niche"), "niche");

  await page.locator("#job-type").click();
  await page.locator("#choose-ndis").click();
  plan = await readPlan(page);
  assert(plan.jobType === "ndis" && plan.fixtures.length === before, "changing to NDIS removed fixtures");
  await page.locator("#job-type").click();
  await page.locator("#choose-private").click();
  plan = await readPlan(page);
  assert(plan.jobType === "private" && plan.fixtures.length === before, "changing back to Private removed fixtures");

  await page.getByRole("button", { name: "Fit" }).click();
  await page.screenshot({ path: `${shots}/03-private-plan.png` });

  await page.locator("#job").click();
  await page.locator('#form-fields input[name="project"]').fill("Sample bathroom");
  await page.locator('#form-fields input[name="client"]').fill("Sample Client");
  await page.locator('#form-fields textarea[name="address"]').fill("1 Example Street");
  await page.locator('#form-fields input[name="drawnBy"]').fill("Sam");
  await page.locator("#form-ok").click();

  const jsonDownload = page.waitForEvent("download");
  await page.locator("#export-json").click();
  const jsonFile = await jsonDownload;
  await jsonFile.saveAs(`${shots}/private-plan.json`);
  const exported = JSON.parse(readFileSync(`${shots}/private-plan.json`, "utf8"));
  assert(exported.jobType === "private", "JSON jobType");
  assert(exported.fixtures.length === before, "JSON fixtures");
  assert(exported.meta.client === "Sample Client" && exported.meta.address === "1 Example Street", "JSON sample job");

  const pdfDownload = page.waitForEvent("download");
  await page.locator("#export-pdf").click();
  const pdfFile = await pdfDownload;
  const pdfPath = `${shots}/private-plan.pdf`;
  await pdfFile.saveAs(pdfPath);
  assert(readFileSync(pdfPath).subarray(0, 5).toString() === "%PDF-", "not a pdf");

  await page.evaluate(async () => navigator.serviceWorker.ready);
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) {
    await page.reload({ waitUntil: "networkidle" });
    await page.evaluate(async () => navigator.serviceWorker.ready);
  }
  await context.setOffline(true);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.querySelector("#job-type")?.textContent === "Private");
  plan = await readPlan(page);
  assert(plan.jobType === "private" && plan.fixtures.length === before, "offline reload lost the private plan");
  await page.screenshot({ path: `${shots}/04-offline.png` });
  console.log("Job type checks passed.");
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
  const [bottom, right, , left] = room.wallIds.map((id) => byId[id]);
  const x = left.a.x + left.thickness / 2;
  const y = bottom.a.y + bottom.thickness / 2;
  return {
    x,
    y,
    width: right.a.x - left.a.x - (left.thickness + right.thickness) / 2,
    depth: plan.rooms[0] ? (byId[room.wallIds[2]].a.y - bottom.a.y - (bottom.thickness + byId[room.wallIds[2]].thickness) / 2) : 0,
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
