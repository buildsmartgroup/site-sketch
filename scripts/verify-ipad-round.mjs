/**
 * iPad check of the fixture sheet, outside dimensions, and thin walls.
 * Example data only.
 */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright";

const PORT = 4178;
const BASE = `http://127.0.0.1:${PORT}/site-sketch/`;
const shots = "/opt/cursor/artifacts/ipad-round";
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
    userAgent:
      "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  });
  const page = await context.newPage();
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "New sketch" }).click();
  await page.locator("#choose-private").click();
  await page.waitForSelector("#screen-editor:not([hidden])");

  await page.locator(".tool[data-tool='room']").click();
  await pen(page, await worldToClient(page, { x: -200, y: -150 }), await worldToClient(page, { x: 700, y: 400 }));
  await page.locator('[data-kind="room-depth"]').first().click();
  await page.locator("#dim-input").fill("2100");
  await page.locator("#dim-ok").click();
  await page.locator('[data-kind="room-width"]').first().click();
  await page.locator("#dim-input").fill("2400");
  await page.locator("#dim-ok").click();
  await page.getByRole("button", { name: "Fit" }).click();

  await page.locator(".tool[data-tool='fixture']").click();
  await page.waitForSelector(".fixture-tile");
  await page.locator(".fixture-tile", { hasText: "Vanity" }).click();
  await page.locator(".size-card[aria-label='Vanity 900']").click();
  await page.locator(".fixture-back").click();
  await page.waitForSelector(".recent-chip");
  await page.screenshot({ path: `${shots}/01-categories-landscape.png` });

  await page.locator("#fixture-search").fill("shower");
  await page.waitForSelector(".size-card");
  await page.screenshot({ path: `${shots}/02-search-shower-landscape.png` });
  assert(await sizesFullyVisible(page), "shower search results are clipped");

  await page.locator("#fixture-search").fill("");
  await page.locator(".fixture-tile", { hasText: "Toilet" }).click();
  await page.waitForSelector(".size-card[aria-label='Close-coupled']");
  await page.screenshot({ path: `${shots}/03-toilet-sizes-landscape.png` });
  assert(await sizesFullyVisible(page), "toilet sizes are clipped in landscape");

  await page.setViewportSize({ width: 820, height: 1180 });
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${shots}/04-toilet-sizes-portrait.png` });
  assert(await sizesFullyVisible(page), "toilet sizes are clipped in portrait");
  await page.locator("#fixture-search").fill("shower");
  await page.waitForSelector(".size-card");
  await page.screenshot({ path: `${shots}/05-search-shower-portrait.png` });
  assert(await sizesFullyVisible(page), "shower sizes are clipped in portrait");

  await page.setViewportSize({ width: 1180, height: 820 });
  await page.locator("#fixture-close").click();
  await page.locator(".tool[data-tool='select']").click();
  const stage = await page.locator("#stage").boundingBox();
  await pen(page, { x: stage.x + 24, y: stage.y + 24 });
  await page.getByRole("button", { name: "Fit" }).click();
  await page.screenshot({ path: `${shots}/06-plan-thin-walls-outside-dims.png` });

  const pdfDownload = page.waitForEvent("download");
  await page.locator("#export-pdf").click();
  const pdfFile = await pdfDownload;
  const pdfPath = `${shots}/sample-plan.pdf`;
  await pdfFile.saveAs(pdfPath);
  assert(readFileSync(pdfPath).subarray(0, 5).toString() === "%PDF-", "not a pdf");

  const before = await readPlan(page);
  assert(before.walls.length === 4, "room was not saved");
  assert(before.jobType === "private", "job type");
  await page.waitForFunction(() => document.querySelector("#save-state")?.textContent === "Saved");
  await page.locator("#back").click();
  await page.waitForSelector("#screen-list:not([hidden]) .project-open");
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector("#screen-list:not([hidden]) .project-open");
  await page.locator(".project-open").first().click();
  await page.waitForFunction(() => {
    const node = document.querySelector("#plan-summary");
    return !!node?.dataset.plan;
  });
  const after = await readPlan(page);
  assert(after.walls.length === before.walls.length, "reopened plan lost walls");
  assert(after.jobType === "private", "reopened plan lost job type");
  console.log("iPad round checks passed.");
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

async function sizesFullyVisible(page) {
  return page.evaluate(() => {
    const scroll = document.querySelector(".fixture-scroll");
    const cards = [...document.querySelectorAll(".size-card")];
    if (!scroll || cards.length === 0) return false;
    return cards.every((card) => {
      card.scrollIntoView({ block: "nearest" });
      const rect = card.getBoundingClientRect();
      const box = scroll.getBoundingClientRect();
      const wide = card.scrollWidth <= card.clientWidth + 2;
      const inside = rect.top >= box.top - 2 && rect.bottom <= box.bottom + 2 && rect.left >= box.left - 2 && rect.right <= box.right + 2;
      return wide && inside;
    });
  });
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
