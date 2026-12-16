# Site Sketch

Buildsmart Group's iPad drafting board for bathroom alterations. One sketch holds the existing room and the proposed room. Pencil draws, a finger pans and pinches, and the sketch stays on the device.

The plan is plain JSON in millimetres. [docs/plan-format.md](docs/plan-format.md) is the contract for later wall elevations and 3D.

## Model

- Units are millimetres. X increases to the right. Y increases upward.
- A wall is a centreline (`a` → `b`) plus a thickness. The default is a 90 mm internal stud, with 110 mm and 150 mm available.
- A room is four walls. The rectangle you drag is the **clear interior**; the walls sit outside it. The label shows the name, the area in m², and the ceiling height.
- Each wall, opening and fixture has `origin` (`existing` or `new`) and `removal` (`keep` or `remove`).
- Existing sheet: existing work in black, removals in red. Proposed sheet: kept existing work, plus new work in blue hatch. New items are hidden on the existing sheet. Removed items are hidden on the proposed sheet.
- Openings (hinged door, cavity slider, window) sit on a wall. Doors default to 820 mm; 720, 770, 820 and 920 are one tap. Head, sill and cavity pocket length are stored for elevations.
- Fixtures are true-size blocks (pan, 720 basin, vanity, hobless shower, bath, grab rails, curtain, niche, mirror, GPO, switch, exhaust, light, 1540/2070 turning circle) with a mounting height AFFL.
- Version 1 sketches (walls and rooms only) still open.

Sketches, including the job title block (client, address, drawn by, date, revision), are kept in IndexedDB and saved as you work. Google Drive backup is off until a client ID is set; see below.

## Drawing

- Apple Pencil (`pointerType: "pen"`) uses the current tool. A finger never draws.
- Keys: `V` select, `R` room, `W` wall, `D` door, `K` cavity slider, `N` window, `F` fixture, `M` dimension, `C` callout, `T` text. Ctrl/Cmd+Z undo.
- Select a wall, opening or fixture and tap **Mark remove** to flag demolition.
- Switch **Existing / Proposed** in the top bar. Anything drawn on Proposed is new work.
- Snap is 10 mm while that step is at least about 8 px on screen.
- Tap a dimension, type a size, and the geometry updates.

## Export

**PDF** writes two A3 landscape sheets, Existing / Demolition and Proposed, at 1:30 or the next standard scale that fits. The title block carries Buildsmart Group, builders licence CDB-U 59708, Registered NDIS Provider 405 012 9043, and info@buildsmartgroup.com.au, plus the job fields entered under **Job**.

**JSON** downloads the version 2 plan described in `docs/plan-format.md`.

On iPad Safari the file goes to the share sheet when the browser allows it, otherwise it downloads. Both work offline because the PDF library is inside the app.

## Drawing

- Apple Pencil (`pointerType: "pen"`) uses the current tool.
- A finger never draws. One finger pans, two fingers pan and pinch-zoom.
- A mouse draws with the left button, pans with the middle or right button (or Alt or Space), and zooms with the wheel. Keys: `V` select, `R` room, `W` wall, Ctrl/Cmd+Z undo.
- Snap is 10 mm while that step is at least about 8 px on screen, then coarser as you zoom out.
- Walls also snap to existing endpoints and to 0°, 45°, and 90°.
- Tap a dimension, type a size, and the geometry updates. The keypad comes up on iPad (`inputmode="decimal"`).

## Google Drive backup

Backup is optional and stays in the browser. There is no server. When a client ID is set, Site Sketch asks Google Identity Services for a token with the `drive.file` scope only, so it can create and update files it owns and cannot see the rest of Drive. Leave the client ID empty and the Connect control stays hidden.

Sketches still load from IndexedDB when Drive is disconnected or the iPad is offline.

### One-time Google Cloud setup

1. Open [Google Cloud Console](https://console.cloud.google.com/) with the Google Workspace account that should own the backups.
2. Create a project, or pick an existing one.
3. Enable the **Google Drive API** (APIs & Services → Library → Google Drive API → Enable).
4. Set the OAuth consent screen (APIs & Services → OAuth consent screen) to **Internal**. Internal keeps the app inside the Workspace.
5. Create an OAuth client ID (APIs & Services → Credentials → Create credentials → OAuth client ID). Application type: **Web application**.
6. Under **Authorized JavaScript origins** add `https://buildsmartgroup.github.io`. Origins have no path. For local dev, also add `http://localhost:5173` and `http://127.0.0.1:4173`.
7. Copy the client ID. It looks like `….apps.googleusercontent.com`. A client ID is public (it ships in the page). Do not create or commit a client secret. This app does not use one.
8. Paste the client ID into `.env` on the `VITE_GOOGLE_CLIENT_ID=` line.
9. Commit that file. The GitHub Pages workflow runs `npm run build`, which bakes the value into the site.

### What gets saved

Connect from the Sketches screen. After each save, the app waits until edits have been idle for 5 seconds, then uploads `<sketch name> (<id>).sitesketch.json` into a **Site Sketch** folder. The folder is found by an app property and created if it is missing. Each sketch is one file, updated in place.

**PDF** also uploads that sketch's A3 PDF next to the JSON. **Back up now** uploads JSON and, when it can, a PDF for every sketch.

Offline edits are queued on the device and sent when the iPad is back online, or the next time the app opens online. The status bar shows `Saved · Drive ✓ 10:03` after a backup, or `Saved · Drive offline, will sync` while a queue is waiting.

On open, while connected, sketches in that folder that are missing on this device or newer than the local copy (`updatedAt`) are imported. A newer local sketch is uploaded. Deleting a sketch on this device does not delete the Drive file, and that sketch is not put back on this device. A new device still receives every file in the folder.

Access tokens last about an hour. The app asks Google to renew them with `prompt: ''` (no dialog). If Safari or the home-screen app cannot renew quietly, a **Reconnect Drive** banner appears. Sign-in opens a Google window. If the home-screen app blocks that window, connect once from Safari, or allow pop-ups.

## Scripts

```bash
npm install
npm test
npm run dev
npm run build
npm run preview
```

The dev server and the production preview both use the `/site-sketch/` base path. GitHub Pages serves the built app at [https://buildsmartgroup.github.io/site-sketch/](https://buildsmartgroup.github.io/site-sketch/).

`scripts/verify-m1.mjs` and `scripts/verify-m2.mjs` build nothing by themselves: run `npm run build` first, then the script serves `dist` and drives an iPad-sized browser with pen and touch pointer events. `verify-m2.mjs` draws an example bathroom, exports PDF and JSON, and checks the sheets.

`scripts/verify-drive.mjs` checks the Drive screens at an iPad size against a mocked Google API. Start the dev server with `VITE_GOOGLE_CLIENT_ID` set to any non-empty client ID, then run the script. `node scripts/verify-drive.mjs --hidden` checks that an empty client ID leaves the control hidden.

## Offline

The production build registers a service worker that precaches the app shell. After one online load, add it to the iPad home screen (Safari → Share → Add to Home Screen) and it opens offline.
