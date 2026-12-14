/**
 * iPad-sized check of Google Drive backup, with Google mocked.
 * The dev server must already be running.
 *
 *   VITE_GOOGLE_CLIENT_ID=test-client.apps.googleusercontent.com npm run dev -- --host 127.0.0.1 --port 5173
 *   node scripts/verify-drive.mjs
 *
 * Empty client id (feature hidden):
 *   node scripts/verify-drive.mjs --hidden http://127.0.0.1:5174/site-sketch/
 */
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const hidden = process.argv.includes("--hidden");
const base = process.argv.find((arg) => arg.startsWith("http")) ?? "http://127.0.0.1:5173/site-sketch/";
const shots = "/opt/cursor/artifacts";
mkdirSync(shots, { recursive: true });
mkdirSync("/tmp/drive-video", { recursive: true });

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1024, height: 768 },
  hasTouch: true,
  isMobile: true,
  deviceScaleFactor: 1,
  userAgent:
    "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  recordVideo: hidden ? undefined : { dir: "/tmp/drive-video", size: { width: 1024, height: 768 } },
});
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (error) => pageErrors.push(error.message));

try {
  if (hidden) await verifyHidden(page, base);
  else await verifyMocked(context, page, base);
  if (pageErrors.length) throw new Error(pageErrors.join("\n"));
  const box = page.viewportSize();
  if (box?.width !== 1024 || box?.height !== 768) throw new Error(`viewport ${box?.width}x${box?.height}`);
  console.log(hidden ? "hidden state ok" : "drive states ok");
} finally {
  const video = page.video();
  await context.close();
  await browser.close();
  if (video) {
    const path = await video.path();
    const { copyFileSync } = await import("node:fs");
    copyFileSync(path, `${shots}/drive-backup.webm`);
    console.log(`${shots}/drive-backup.webm`);
  }
}

async function verifyHidden(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "New sketch" }).waitFor();
  if (!(await page.locator("#drive-panel").isHidden())) throw new Error("Drive panel should stay hidden without a client ID");
  if (!(await page.locator("#drive-banner").isHidden())) throw new Error("Reconnect banner should stay hidden");
  if (await page.getByRole("button", { name: "Connect Google Drive" }).count()) {
    throw new Error("Connect should not be visible without a client ID");
  }
  await page.locator("#new-sketch").click();
  await page.locator("#job-type-cancel").click();
  await page.locator("#job-type-layer").waitFor({ state: "hidden" });
}

async function verifyMocked(context, page, url) {
  const drive = mockDrive();
  await context.route(/https:\/\/accounts\.google\.com\/.*/, (route) => {
    route.fulfill({
      status: 200,
      contentType: "text/javascript",
      body: `
        window.__gisPrompts = [];
        window.google = { accounts: { oauth2: {
          initTokenClient(config) {
            window.__gisScope = config.scope;
            return {
              requestAccessToken(over) {
                const prompt = over && "prompt" in over ? over.prompt : undefined;
                window.__gisPrompts.push(prompt);
                const block = sessionStorage.getItem("drive-block-silent") === "1";
                if (block && prompt === "") {
                  config.error_callback && config.error_callback({ type: "unknown", message: "interaction_required" });
                  return;
                }
                config.callback({
                  access_token: "ya29.mock-token",
                  expires_in: 3600,
                  scope: config.scope,
                  token_type: "Bearer",
                });
              },
            };
          },
          revoke() {},
        } } };
      `,
    });
  });
  await context.route(/https:\/\/www\.googleapis\.com\/.*/, (route) => drive.handle(route));

  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Connect Google Drive" }).waitFor();
  await page.screenshot({ path: `${shots}/drive-not-connected.png` });

  await page.getByRole("button", { name: "Connect Google Drive" }).click();
  await page.locator("#drive-panel[data-state='connected']").waitFor();
  const scope = await page.evaluate(() => window.__gisScope);
  const prompts = await page.evaluate(() => window.__gisPrompts);
  if (!String(scope).includes("drive.file")) throw new Error(`scope ${scope}`);
  if (!prompts.includes("consent")) throw new Error(`prompts ${JSON.stringify(prompts)}`);

  await page.locator("#new-sketch").click();
  await page.locator("#choose-ndis").click();
  await page.locator("#screen-editor:not([hidden])").waitFor();
  await page.locator("#drive-status").filter({ hasText: /Drive ✓ \d{1,2}:\d{2}/ }).waitFor({ timeout: 15000 });
  await page.screenshot({ path: `${shots}/drive-status-saved.png` });
  if (!drive.names.some((name) => name.endsWith(".sitesketch.json"))) throw new Error(`uploads ${drive.names.join(", ")}`);
  if (!drive.folderNames.includes("Site Sketch")) throw new Error("Site Sketch folder was not created");

  await page.locator("#back").click();
  await page.locator("#drive-summary").filter({ hasText: /Connected · last backup/ }).waitFor({ timeout: 15000 });
  await page.getByRole("button", { name: "Back up now" }).waitFor();
  await page.getByRole("button", { name: "Disconnect" }).waitFor();
  await page.screenshot({ path: `${shots}/drive-connected.png` });

  await page.locator(".project-open").first().click();
  await page.locator("#screen-editor:not([hidden])").waitFor();
  await context.setOffline(true);
  await page.locator("#job-type").click();
  await page.locator("#choose-private").click();
  await page.waitForFunction(() => document.querySelector("#job-type")?.textContent === "Private");
  await page.waitForFunction(() => {
    const save = document.querySelector("#save-state")?.textContent;
    const drive = document.querySelector("#drive-status")?.textContent ?? "";
    return save === "Saved" && drive.includes("Drive offline, will sync");
  });
  const queued = await page.evaluate(() => JSON.parse(localStorage.getItem("site-sketch:drive") ?? "{}").queue ?? []);
  if (!queued.some((job) => job.kind === "json")) throw new Error(`queue ${JSON.stringify(queued)}`);
  await page.screenshot({ path: `${shots}/drive-offline.png` });

  await context.setOffline(false);
  await page.locator("#drive-status").filter({ hasText: /Drive ✓ \d{1,2}:\d{2}/ }).waitFor({ timeout: 15000 });

  await page.evaluate(() => sessionStorage.setItem("drive-block-silent", "1"));
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator("#drive-banner:not([hidden])").waitFor({ timeout: 10000 });
  await page.getByRole("button", { name: "Reconnect Drive" }).first().waitFor();
  const silent = await page.evaluate(() => window.__gisPrompts);
  if (!silent.includes("")) throw new Error(`silent prompts ${JSON.stringify(silent)}`);
  await page.screenshot({ path: `${shots}/drive-reconnect.png` });
}

function mockDrive() {
  const files = new Map();
  let seq = 1;
  const names = [];
  const folderNames = [];
  let folderId = null;

  function cors(req) {
    return {
      "access-control-allow-origin": req.headers().origin || "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "GET,POST,PATCH,OPTIONS",
      "content-type": "application/json",
    };
  }

  function json(route, body, status = 200) {
    return route.fulfill({ status, headers: cors(route.request()), body: JSON.stringify(body) });
  }

  async function handle(route) {
    const req = route.request();
    if (req.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: cors(req) });
      return;
    }
    const url = new URL(req.url());
    const path = url.pathname;
    try {
      if (path.includes("/upload/drive/")) {
        const existing = path.split("/").pop();
        const id = existing && existing !== "files" && files.has(existing) ? existing : `file-${seq++}`;
        const meta = firstJson(req.postData() ?? "") ?? {};
        const name = typeof meta.name === "string" ? meta.name : id;
        names.push(name);
        files.set(id, {
          id,
          name,
          mimeType: meta.mimeType ?? "application/octet-stream",
          appProperties: meta.appProperties ?? {},
        });
        await json(route, { id, name, appProperties: meta.appProperties ?? {} });
        return;
      }
      if (path === "/drive/v3/files" && req.method() === "POST") {
        const meta = req.postDataJSON();
        folderId = "folder-1";
        folderNames.push(meta.name);
        await json(route, { id: folderId });
        return;
      }
      if (path === "/drive/v3/files" && req.method() === "GET") {
        const q = url.searchParams.get("q") ?? "";
        if (q.includes("siteSketchRole")) {
          await json(route, { files: folderId ? [{ id: folderId, name: "Site Sketch", mimeType: "application/vnd.google-apps.folder", appProperties: { siteSketchRole: "root" } }] : [] });
          return;
        }
        await json(route, { files: [...files.values()] });
        return;
      }
      const fileId = path.split("/").pop();
      if (path.startsWith("/drive/v3/files/") && url.searchParams.get("alt") === "media") {
        const file = files.get(fileId);
        await json(route, file ? { id: file.appProperties?.siteSketchProjectId, name: "Sketch", createdAt: 1, updatedAt: Number(file.appProperties?.siteSketchUpdatedAt ?? 0), plan: { version: 2, units: "mm" } } : {});
        return;
      }
      if (path.startsWith("/drive/v3/files/") && req.method() === "GET") {
        if (fileId === folderId) {
          await json(route, { id: folderId, trashed: false, mimeType: "application/vnd.google-apps.folder" });
          return;
        }
        await json(route, { id: fileId }, files.has(fileId) ? 200 : 404);
        return;
      }
      console.error("unhandled drive request", req.method(), url.toString());
      await json(route, { error: url.toString() }, 500);
    } catch (error) {
      console.error(error);
      await json(route, { error: "mock failed" }, 500);
    }
  }

  return { handle, names, folderNames };
}

function firstJson(text) {
  const start = text.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    if (text[i] === "{") depth += 1;
    else if (text[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}
