/**
 * Confirm the grouped fixture panel at Safari-tab sizes, Private and NDIS.
 * Example data only.
 */
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const PORT = 4182;
const BASE = `http://127.0.0.1:${PORT}/site-sketch/`;
const shots = "/opt/cursor/artifacts/palette-viewports";
mkdirSync(shots, { recursive: true });

const preview = spawn(
  process.execPath,
  ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"],
  { stdio: "inherit" },
);

const sizes = [
  [1024, 768, "1024x768"],
  [1024, 700, "1024x700"],
  [768, 1024, "768x1024"],
];

let browser;
try {
  await waitFor(BASE);
  browser = await chromium.launch({ headless: true });
  for (const mode of ["private", "ndis"]) {
    for (const [width, height, name] of sizes) {
      const context = await browser.newContext({
        viewport: { width, height },
        deviceScaleFactor: 2,
        hasTouch: true,
        isMobile: true,
      });
      const page = await context.newPage();
      await page.goto(BASE, { waitUntil: "networkidle" });
      const version = (await page.locator("#list-version").textContent())?.trim() ?? "";
      assert(/^v[0-9a-f]+ \d{4}-\d{2}-\d{2}$/.test(version), `version stamp ${version}`);
      await page.getByRole("button", { name: "New sketch" }).click();
      await page.locator(mode === "private" ? "#choose-private" : "#choose-ndis").click();
      await page.waitForSelector("#screen-editor:not([hidden])");
      assert((await page.locator("#app-version").textContent())?.trim() === version, "status version");
      await page.locator(".tool[data-tool='fixture']").click();
      await page.waitForSelector(".fixture-tile");
      const info = await page.evaluate(() => {
        const sheet = document.querySelector("#palette");
        const style = getComputedStyle(sheet);
        const rect = sheet.getBoundingClientRect();
        const names = [...document.querySelectorAll(".fixture-tile")].map((tile) => tile.getAttribute("aria-label"));
        const vanityTiles = names.filter((label) => label === "Vanity").length;
        const sizeCards = document.querySelectorAll(".size-card").length;
        return {
          position: style.position,
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          names,
          vanityTiles,
          sizeCards,
          search: !!document.querySelector("#fixture-search"),
          ndisInside: !!sheet.querySelector("#palette-ndis"),
        };
      });
      assert(info.position === "fixed", `${mode} ${name} panel is not fixed`);
      assert(info.height > 400, `${mode} ${name} panel is a strip (${info.height}px)`);
      assert(info.search, "search missing");
      assert(info.ndisInside, "NDIS control is outside the panel");
      assert(info.sizeCards === 0, `${mode} ${name} opened straight onto a size strip`);
      assert(info.names.includes("Toilet") && info.names.includes("Shower"), `${mode} ${name} missing tiles ${info.names.join(",")}`);
      assert(info.vanityTiles === 1, `${mode} ${name} showed ${info.vanityTiles} vanity buttons`);
      if (mode === "private" && name === "1024x768") {
        await page.screenshot({ path: `${shots}/private-1024x768.png` });
        await page.locator("#palette-ndis").click();
        await page.waitForSelector("#palette-extra .fixture-tile");
        const extra = await page.locator("#palette-extra .fixture-tile").count();
        assert(extra > 0, "NDIS group did not open inside the panel");
        await page.screenshot({ path: `${shots}/private-1024x768-ndis-group.png` });
      }
      await context.close();
    }
  }
  console.log("Palette viewport checks passed.");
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
