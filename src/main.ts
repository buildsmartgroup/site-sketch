import { deleteProject, listProjects, putProject } from "./db";
import { Editor, type Pending, type PointerInput } from "./editor";
import { CATALOG, fixtureLibrary, libraryItems, variantDetail, type LibraryCategory, type PaletteItem } from "./fixtures";
import { niceScaleMm, parseMm, worldToScreen } from "./geometry";
import { screenLabels } from "./labels";
import { DOOR_WIDTHS, WINDOW_WIDTHS, openingFrame } from "./openings";
import { planToPdfBlob } from "./pdf";
import { isVisible } from "./phase";
import { createDriveBackup } from "./drive-backup";
import { fixtureById, openingById, removalState, roomById, roomMetrics, sanitizePlan, sketchTitle } from "./plan";
import { startUpdateChecks } from "./pwa";
import { paint } from "./render";
import { fileStem, saveFile } from "./share";
import { emptyPlan, isThickness, type DimTarget, type JobType, type PlanMeta, type Project, type Tool, type View } from "./types";

const TOOLS: Tool[] = ["select", "room", "wall", "door", "cavity", "window", "fixture", "dim", "callout", "text"];
const KEYS: Record<string, Tool> = {
  v: "select",
  r: "room",
  w: "wall",
  d: "door",
  k: "cavity",
  n: "window",
  f: "fixture",
  m: "dim",
  c: "callout",
  t: "text",
};

const screenList = document.querySelector<HTMLElement>("#screen-list")!;
const screenEditor = document.querySelector<HTMLElement>("#screen-editor")!;
const projectList = document.querySelector<HTMLUListElement>("#project-list")!;
const emptyState = document.querySelector<HTMLElement>("#empty-state")!;
const storageError = document.querySelector<HTMLElement>("#storage-error")!;
const projectName = document.querySelector<HTMLElement>("#project-name")!;
const stage = document.querySelector<HTMLElement>("#stage")!;
const canvas = document.querySelector<HTMLCanvasElement>("#plan")!;
const overlay = document.querySelector<HTMLElement>("#overlay")!;
const liveReadout = document.querySelector<HTMLElement>("#live-readout")!;
const snapReadout = document.querySelector<HTMLElement>("#snap-readout")!;
const hud = document.querySelector<HTMLElement>("#hud")!;
const scaleBar = document.querySelector<HTMLElement>("#scale-bar")!;
const scaleLabel = document.querySelector<HTMLElement>("#scale-label")!;
const saveState = document.querySelector<HTMLElement>("#save-state")!;
const planSummary = document.querySelector<HTMLElement>("#plan-summary")!;
const phaseHint = document.querySelector<HTMLElement>("#phase-hint")!;
const undoButton = document.querySelector<HTMLButtonElement>("#undo")!;
const redoButton = document.querySelector<HTMLButtonElement>("#redo")!;
const deleteButton = document.querySelector<HTMLButtonElement>("#delete")!;
const dimLayer = document.querySelector<HTMLElement>("#dim-layer")!;
const dimForm = document.querySelector<HTMLFormElement>("#dim-editor")!;
const dimTitle = document.querySelector<HTMLElement>("#dim-title")!;
const dimInput = document.querySelector<HTMLInputElement>("#dim-input")!;
const dimError = document.querySelector<HTMLElement>("#dim-error")!;
const formLayer = document.querySelector<HTMLElement>("#form-layer")!;
const formPanel = document.querySelector<HTMLFormElement>("#form-panel")!;
const formTitle = document.querySelector<HTMLElement>("#form-title")!;
const formFields = document.querySelector<HTMLElement>("#form-fields")!;
const formError = document.querySelector<HTMLElement>("#form-error")!;
const inspector = document.querySelector<HTMLElement>("#inspector")!;

const LAST_KEY = "site-sketch:last";

let projects: Project[] = [];
let current: Project | null = null;
let suppressSave = false;
let saveTimer = 0;
let saveQueue: Promise<void> = Promise.resolve();
let renamingId: string | null = null;
let confirmingId: string | null = null;
let dimensionCommit: ((mm: number) => void) | null = null;
let dimensionMin = 10;
let dimensionMax = 1_000_000;
let formSave: ((values: Record<string, string>) => void) | null = null;
let formSaved = false;
let inspectorKey = "";

const editor = new Editor({
  onCommit: () => scheduleSave(),
  onView: () => {
    render();
    scheduleSave();
  },
  onPending: (pending) => {
    if (pending) openPending(pending);
  },
});

document.querySelector<HTMLButtonElement>("#new-sketch")!.addEventListener("click", () => openJobType("create"));
document.querySelector<HTMLButtonElement>("#back")!.addEventListener("click", () => void showList());
undoButton.addEventListener("click", () => editor.undo());
redoButton.addEventListener("click", () => editor.redo());
deleteButton.addEventListener("click", () => editor.deleteSelection());
document.querySelector<HTMLButtonElement>("#fit")!.addEventListener("click", () => editor.frameContent());
document.querySelector<HTMLButtonElement>("#zoom-in")!.addEventListener("click", () => editor.zoomBy(1.25));
document.querySelector<HTMLButtonElement>("#zoom-out")!.addEventListener("click", () => editor.zoomBy(1 / 1.25));
document.querySelector<HTMLButtonElement>("#job")!.addEventListener("click", () => openJob());
document.querySelector<HTMLButtonElement>("#export-pdf")!.addEventListener("click", () => void exportPdf());
document.querySelector<HTMLButtonElement>("#export-json")!.addEventListener("click", () => void exportJson());
document.querySelector<HTMLButtonElement>("#job-type")!.addEventListener("click", () => openJobType("change"));
document.querySelector<HTMLButtonElement>("#choose-ndis")!.addEventListener("click", () => chooseJobType("ndis"));
document.querySelector<HTMLButtonElement>("#choose-private")!.addEventListener("click", () => chooseJobType("private"));
document.querySelector<HTMLButtonElement>("#job-type-cancel")!.addEventListener("click", closeJobType);
document.querySelector<HTMLButtonElement>("#job-type-backdrop")!.addEventListener("click", closeJobType);
document.querySelector<HTMLButtonElement>("#fixture-close")!.addEventListener("click", () => editor.setTool("select"));
document.querySelector<HTMLInputElement>("#fixture-search")!.addEventListener("input", (event) => {
  fixtureQuery = (event.target as HTMLInputElement).value;
  openCategory = null;
  fixtureSignature = "";
  syncFixtureSheet();
});
document.querySelector<HTMLButtonElement>("#palette-ndis")!.addEventListener("click", () => {
  ndisOpen = !ndisOpen;
  openCategory = null;
  fixtureSignature = "";
  syncFixtureSheet();
});
document.querySelector<HTMLButtonElement>("#phase-existing")!.addEventListener("click", () => editor.setSheet("existing"));
document.querySelector<HTMLButtonElement>("#phase-proposed")!.addEventListener("click", () => editor.setSheet("proposed"));

for (const button of document.querySelectorAll<HTMLButtonElement>(".tool")) {
  button.addEventListener("click", () => {
    const tool = button.dataset.tool;
    if (isTool(tool)) editor.setTool(tool);
  });
}
for (const button of document.querySelectorAll<HTMLButtonElement>(".thick")) {
  button.addEventListener("click", () => {
    const thickness = Number(button.dataset.thickness);
    if (isThickness(thickness)) editor.setThickness(thickness);
  });
}

canvas.addEventListener("pointerdown", onPointerDown, { passive: false });
canvas.addEventListener("pointermove", onPointerMove);
canvas.addEventListener("pointerup", onPointerUp);
canvas.addEventListener("pointercancel", onPointerUp);
canvas.addEventListener("wheel", onWheel, { passive: false });
stage.addEventListener("contextmenu", (event) => event.preventDefault());
for (const type of ["gesturestart", "gesturechange", "gestureend"] as const) {
  document.addEventListener(type, (event) => event.preventDefault(), { passive: false });
}

dimForm.addEventListener("submit", (event) => {
  event.preventDefault();
  commitDimension();
});
document.querySelector<HTMLButtonElement>("#dim-cancel")!.addEventListener("click", closeDimension);
document.querySelector<HTMLButtonElement>("#dim-backdrop")!.addEventListener("click", closeDimension);
formPanel.addEventListener("submit", (event) => {
  event.preventDefault();
  commitForm();
});
document.querySelector<HTMLButtonElement>("#form-cancel")!.addEventListener("click", () => closeForm());
document.querySelector<HTMLButtonElement>("#form-backdrop")!.addEventListener("click", () => closeForm());

window.addEventListener("keydown", onKeyDown);
window.addEventListener("keyup", onKeyUp);
window.addEventListener("resize", measureAndRender);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") void flushSave().then(() => drive.flushNow());
});
new ResizeObserver(() => measureAndRender()).observe(stage);

const drive = createDriveBackup({
  beforeSync: () => flushSave(),
  renderPdf: async (project) => {
    const blob = await planToPdfBlob(project.plan);
    return new Uint8Array(await blob.arrayBuffer());
  },
  onImported(project) {
    const index = projects.findIndex((item) => item.id === project.id);
    if (index >= 0) projects[index] = project;
    else projects.unshift(project);
    projects.sort((a, b) => b.updatedAt - a.updatedAt);
    if (!screenList.hidden && !current) renderList();
    if (current?.id === project.id && project.updatedAt !== current.updatedAt) void openProject(project);
  },
  onDeleted(id) {
    projects = projects.filter((item) => item.id !== id);
    if (current?.id === id) {
      current = null;
      screenEditor.hidden = true;
      screenList.hidden = false;
    }
    if (!screenList.hidden) renderList();
  },
});

void boot();
startUpdateChecks();

async function boot(): Promise<void> {
  for (const id of ["list-version", "app-version"]) {
    const node = document.getElementById(id);
    if (node) node.textContent = __APP_VERSION__;
  }
  try {
    projects = await listProjects();
    storageError.hidden = true;
  } catch (error) {
    storageError.hidden = false;
    storageError.textContent = error instanceof Error ? error.message : "Sketches could not be opened on this device.";
  }
  await drive.syncOnOpen();
  const lastId = localStorage.getItem(LAST_KEY);
  const last = projects.find((project) => project.id === lastId);
  if (last) await openProject(last);
  else renderList();
}

function openJobType(mode: "create" | "change"): void {
  const layer = document.querySelector<HTMLElement>("#job-type-layer")!;
  layer.dataset.mode = mode;
  document.querySelector<HTMLElement>("#job-type-title")!.textContent = mode === "create" ? "New plan" : "Job type";
  layer.hidden = false;
}

function closeJobType(): void {
  document.querySelector<HTMLElement>("#job-type-layer")!.hidden = true;
}

function chooseJobType(jobType: JobType): void {
  const mode = document.querySelector<HTMLElement>("#job-type-layer")!.dataset.mode;
  closeJobType();
  if (mode === "change") editor.setJobType(jobType);
  else void createSketch(jobType);
}

async function createSketch(jobType: JobType): Promise<void> {
  const now = Date.now();
  const plan = emptyPlan();
  plan.jobType = jobType;
  plan.meta.date = new Date(now).toISOString().slice(0, 10);
  const project: Project = {
    id: crypto.randomUUID(),
    name: nextSketchName(projects),
    createdAt: now,
    updatedAt: now,
    plan,
    sheet: "existing",
  };
  projects.unshift(project);
  try {
    await putProject(structuredClone(project));
  } catch (error) {
    projects.shift();
    storageError.hidden = false;
    storageError.textContent = error instanceof Error ? error.message : "The sketch could not be saved on this device.";
    return;
  }
  drive.noteSaved(project);
  await openProject(project);
}

async function openProject(project: Project): Promise<void> {
  localStorage.setItem(LAST_KEY, project.id);
  suppressSave = true;
  current = project;
  projectName.textContent = project.name;
  screenList.hidden = true;
  screenEditor.hidden = false;
  await nextFrame();
  measure();
  editor.load(sanitizePlan(project.plan), sanitizeView(project.view), project.sheet === "proposed" ? "proposed" : "existing");
  suppressSave = false;
  closeDimension();
  closeForm(true);
  stage.focus();
}

async function showList(): Promise<void> {
  closeDimension();
  closeForm(true);
  await flushSave();
  localStorage.removeItem(LAST_KEY);
  current = null;
  screenEditor.hidden = true;
  screenList.hidden = false;
  renderList();
}

function renderList(): void {
  projectList.replaceChildren();
  emptyState.hidden = projects.length > 0;
  for (const project of projects) projectList.append(renderRow(project));
}

function renderRow(project: Project): HTMLLIElement {
  const row = document.createElement("li");
  row.className = "project";
  if (renamingId === project.id) {
    const form = document.createElement("form");
    form.className = "rename-row";
    const input = document.createElement("input");
    input.value = project.name;
    input.maxLength = 80;
    input.ariaLabel = "Sketch name";
    input.required = true;
    const save = document.createElement("button");
    save.type = "submit";
    save.textContent = "Save";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "Cancel";
    cancel.addEventListener("click", () => {
      renamingId = null;
      renderList();
    });
    form.append(input, save, cancel);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const name = input.value.trim();
      if (!name) return;
      void renameProject(project, name);
    });
    row.append(form);
    queueMicrotask(() => {
      input.focus();
      input.select();
    });
    return row;
  }

  const open = document.createElement("button");
  open.type = "button";
  open.className = "project-open";
  const name = document.createElement("span");
  name.className = "project-name";
  name.textContent = project.name;
  const meta = document.createElement("span");
  meta.className = "project-meta";
  const walls = project.plan?.walls?.length ?? 0;
  const fixtures = project.plan?.fixtures?.length ?? 0;
  const job = project.plan?.jobType === "private" ? "Private" : "NDIS";
  const counts = fixtures
    ? `${walls} walls · ${fixtures} fixtures`
    : `${walls} ${walls === 1 ? "wall" : "walls"}`;
  meta.textContent = `${job} · ${formatWhen(project.updatedAt)} · ${counts}`;
  open.append(name, meta);
  open.addEventListener("click", () => void openProject(project));

  const actions = document.createElement("div");
  actions.className = confirmingId === project.id ? "confirm-actions" : "project-actions";
  if (confirmingId === project.id) {
    const yes = document.createElement("button");
    yes.type = "button";
    yes.className = "danger";
    yes.textContent = "Delete";
    yes.addEventListener("click", () => void removeProject(project.id));
    const no = document.createElement("button");
    no.type = "button";
    no.textContent = "Keep";
    no.addEventListener("click", () => {
      confirmingId = null;
      renderList();
    });
    actions.append(yes, no);
  } else {
    const rename = document.createElement("button");
    rename.type = "button";
    rename.textContent = "Rename";
    rename.addEventListener("click", () => {
      renamingId = project.id;
      confirmingId = null;
      renderList();
    });
    const destroy = document.createElement("button");
    destroy.type = "button";
    destroy.className = "danger";
    destroy.textContent = "Delete";
    destroy.addEventListener("click", () => {
      confirmingId = project.id;
      renamingId = null;
      renderList();
    });
    actions.append(rename, destroy);
  }
  row.append(open, actions);
  return row;
}

async function renameProject(project: Project, name: string): Promise<void> {
  project.name = name;
  project.updatedAt = Date.now();
  if (current?.id === project.id) {
    current.name = name;
    projectName.textContent = name;
  }
  renamingId = null;
  await putProject(structuredClone(project));
  drive.noteSaved(project);
  renderList();
}

async function removeProject(id: string): Promise<void> {
  await deleteProject(id);
  projects = projects.filter((project) => project.id !== id);
  if (current?.id === id) current = null;
  drive.noteDeleted(id);
  confirmingId = null;
  renderList();
}

function measure(): void {
  const rect = stage.getBoundingClientRect();
  editor.setCanvasSize(rect.width, rect.height);
}

function measureAndRender(): void {
  if (screenEditor.hidden) return;
  measure();
  render();
}

function render(): void {
  const width = editor.canvas.width;
  const height = editor.canvas.height;
  const dpr = window.devicePixelRatio || 1;
  const bufferW = Math.max(1, Math.round(width * dpr));
  const bufferH = Math.max(1, Math.round(height * dpr));
  if (canvas.width !== bufferW || canvas.height !== bufferH) {
    canvas.width = bufferW;
    canvas.height = bufferH;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx || width < 1 || height < 1) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const plan = editor.displayPlan();
  const selectedId = editor.selection.kind === "none" ? null : editor.selection.id;
  paint(ctx, plan, editor.view, width, height, {
    sheet: editor.sheet,
    grid: true,
    background: true,
    labels: false,
    highlightedWalls: editor.highlightedWallIds(),
    selectedId,
  });
  renderLabels(plan);
  renderResizeHandles();
  renderLockBadges(plan);
  renderInspector();
  renderChrome();
}

function renderLabels(plan: ReturnType<Editor["displayPlan"]>): void {
  overlay.replaceChildren();
  for (const label of screenLabels(plan, editor.view, editor.sheet)) {
    if (label.x < -280 || label.y < -280 || label.x > editor.canvas.width + 280 || label.y > editor.canvas.height + 280) continue;
    const node = document.createElement(label.provisional || label.kind === "room" || label.kind === "manual" ? "div" : "button");
    node.className = `${label.kind}-label${label.provisional ? " dim-live" : ""}`;
    node.style.left = `${label.x}px`;
    node.style.top = `${label.y}px`;
    if (label.kind === "dim" || label.kind === "manual") node.style.setProperty("--rot", `${label.rotation}deg`);
    node.textContent = label.text;
    if (label.id && editor.selection.kind !== "none" && editor.selection.id === label.id) node.classList.add("label-selected");
    if (label.kind === "dim" && label.dim) {
      node.dataset.kind = label.dim.kind;
      node.dataset.mm = label.text;
      if (label.dim.kind === "wall") node.dataset.wallId = label.dim.wallId;
      else if (label.dim.kind !== "opening") node.dataset.roomId = label.dim.roomId;
    }
    if (node instanceof HTMLButtonElement && !label.provisional) {
      node.type = "button";
      node.addEventListener("click", (event) => {
        event.stopPropagation();
        if (label.kind === "dim" && label.dim) openDimension(label.dim, Number(label.text));
        else if (label.kind === "opening" && label.id) {
          const opening = openingById(editor.plan, label.id);
          if (!opening) return;
          editor.choose({ kind: "opening", id: label.id });
          openNumber("Opening width", opening.width, 100, 10000, (mm) => editor.applyDimension({ kind: "opening", openingId: label.id! }, mm));
        } else if (label.kind === "callout" && label.id) {
          const callout = editor.plan.callouts.find((item) => item.id === label.id);
          if (!callout) return;
          editor.choose({ kind: "callout", id: callout.id });
          openForm("Callout", [{ name: "text", label: "Note", value: callout.text, multiline: true }], (values) => {
            editor.setCalloutText(callout.id, values.text ?? "");
          });
        } else if (label.kind === "text" && label.id) {
          const note = editor.plan.notes.find((item) => item.id === label.id);
          if (!note) return;
          editor.choose({ kind: "text", id: note.id });
          openForm("Text", [{ name: "text", label: "Text", value: note.text, multiline: true }], (values) => {
            editor.setNoteText(note.id, values.text ?? "");
          });
        }
      });
    }
    overlay.append(node);
  }
}

function renderResizeHandles(): void {
  for (const handle of editor.resizeHandles()) {
    const screen = worldToScreen(handle, editor.view);
    const node = document.createElement("div");
    node.className = `room-handle${handle.handle.length === 1 ? " edge" : ""}`;
    node.style.left = `${screen.x}px`;
    node.style.top = `${screen.y}px`;
    node.dataset.handle = handle.handle;
    if (handle.handle === "e" || handle.handle === "w") node.style.setProperty("--handle-rot", "90deg");
    overlay.append(node);
  }
}

function renderLockBadges(plan: ReturnType<Editor["displayPlan"]>): void {
  for (const fixture of plan.fixtures) {
    if (!fixture.locked || fixture.id.startsWith("preview-") || !isVisible(fixture, editor.sheet)) continue;
    overlay.append(lockBadge(fixture.x, fixture.y, () => editor.choose({ kind: "fixture", id: fixture.id })));
  }
  for (const opening of plan.openings) {
    if (!opening.locked || opening.id.startsWith("preview-") || !isVisible(opening, editor.sheet)) continue;
    const wall = editor.plan.walls.find((item) => item.id === opening.wallId);
    const frame = wall && openingFrame(wall, opening);
    if (!frame) continue;
    overlay.append(lockBadge(frame.center.x, frame.center.y, () => editor.choose({ kind: "opening", id: opening.id })));
  }
}

function lockBadge(x: number, y: number, onPress: () => void): HTMLButtonElement {
  const screen = worldToScreen({ x, y }, editor.view);
  const node = document.createElement("button");
  node.type = "button";
  node.className = "lock-badge";
  node.setAttribute("aria-label", "Locked");
  node.style.left = `${screen.x}px`;
  node.style.top = `${screen.y}px`;
  node.innerHTML = PADLOCK;
  node.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    event.stopPropagation();
    onPress();
  });
  return node;
}

function lockButton(kind: "fixture" | "opening", id: string, locked: boolean): HTMLButtonElement {
  const control = document.createElement("button");
  control.type = "button";
  control.id = locked ? "unlock-item" : "lock-item";
  control.className = "lock-btn";
  control.innerHTML = `${PADLOCK}<span>${locked ? "Unlock" : "Lock"}</span>`;
  control.addEventListener("click", (event) => {
    event.stopPropagation();
    editor.lockItem(kind, id, !locked);
  });
  return control;
}

const PADLOCK = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 11V8a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;

function renderInspector(): void {
  const lockedCount = editor.plan.fixtures.filter((item) => item.locked).length + editor.plan.openings.filter((item) => item.locked).length;
  const key = `${inspectorSignature()}|locks:${lockedCount}`;
  const show = editor.selection.kind !== "none" || lockedCount > 0;
  inspector.hidden = !show;
  if (!show) {
    inspectorKey = "";
    return;
  }
  if (key === inspectorKey) return;
  inspectorKey = key;
  inspector.replaceChildren();
  if (editor.selection.kind === "none") {
    const label = document.createElement("span");
    label.className = "inspector-label";
    label.textContent = `${lockedCount} locked`;
    inspector.append(label, unlockAllButton());
    return;
  }
  const label = document.createElement("span");
  label.className = "inspector-label";
  label.textContent = editor.hudText() || "Selected";
  inspector.append(label);
  if (editor.selection.kind === "fixture" || editor.selection.kind === "opening") {
    const item = editor.selection.kind === "fixture"
      ? fixtureById(editor.plan, editor.selection.id)
      : openingById(editor.plan, editor.selection.id);
    if (item) inspector.append(lockButton(editor.selection.kind, item.id, item.locked));
  }
  if (lockedCount > 0) inspector.append(unlockAllButton());
  const removal = removalState(editor.plan, editor.selection);
  if (removal) inspector.append(button(removal === "remove" ? "Keep" : "Mark remove", () => editor.toggleRemoval(), "remove-toggle"));
  if (editor.selection.kind === "room") {
    const room = roomById(editor.plan, editor.selection.id);
    if (!room) return;
    inspector.append(button("Room details", () => {
      openForm("Room details", [
        { name: "name", label: "Room name", value: room.name },
        { name: "ceiling", label: "Ceiling height mm", value: String(room.ceiling) },
      ], (values) => {
        const ceiling = parseMm(values.ceiling ?? "");
        editor.setRoomFields(room.id, {
          name: values.name ?? "",
          ceiling: ceiling ?? room.ceiling,
        });
      });
    }));
  }
  if (editor.selection.kind === "opening") {
    const opening = openingById(editor.plan, editor.selection.id);
    if (!opening) return;
    const widths = opening.kind === "window" ? WINDOW_WIDTHS : DOOR_WIDTHS;
    for (const width of widths) {
      const chip = button(String(width), () => editor.applyDimension({ kind: "opening", openingId: opening.id }, width));
      chip.classList.add("chip");
      chip.setAttribute("aria-pressed", String(opening.width === width));
      inspector.append(chip);
    }
    inspector.append(button(`${Math.round(opening.width)} mm`, () => {
      openNumber("Opening width", opening.width, 100, 10000, (mm) => editor.applyDimension({ kind: "opening", openingId: opening.id }, mm));
    }));
    if (opening.kind === "hinged") {
      inspector.append(button("Hinge", () => editor.flipOpening("hand")));
      inspector.append(button("Swing", () => editor.flipOpening("side")));
    } else if (opening.kind === "cavity") {
      inspector.append(button("Pocket", () => editor.flipOpening("hand")));
    }
    inspector.append(button(`Head ${Math.round(opening.head)}`, () => {
      openNumber("Head height", opening.head, 100, 8000, (mm) => editor.patchOpening(opening.id, { head: mm }));
    }));
    if (opening.kind === "window") {
      inspector.append(button(`Sill ${Math.round(opening.sill)}`, () => {
        openNumber("Sill height", opening.sill, 0, 8000, (mm) => editor.patchOpening(opening.id, { sill: mm }));
      }));
    }
  }
  if (editor.selection.kind === "fixture") {
    const fixture = fixtureById(editor.plan, editor.selection.id);
    if (!fixture) return;
    const spec = CATALOG[fixture.kind];
    inspector.append(button("Rotate", () => editor.rotateSelection()));
    if (fixture.kind === "toilet") {
      inspector.append(button(fixture.clearance ? "Clearance on" : "Clearance", () => {
        editor.setFixtureFields(fixture.id, { clearance: !fixture.clearance });
      }));
    }
    if (fixture.screen) {
      const hobless = button("Hobless", () => editor.setFixtureFields(fixture.id, { hob: false }));
      const hob = button("Hob", () => editor.setFixtureFields(fixture.id, { hob: true }));
      hobless.classList.add("chip");
      hob.classList.add("chip");
      hobless.setAttribute("aria-pressed", String(!fixture.hob));
      hob.setAttribute("aria-pressed", String(fixture.hob));
      inspector.append(hobless, hob);
    }
    if (fixture.kind === "turning") {
      inspector.append(button("1540", () => editor.setFixtureFields(fixture.id, { diameter: 1540 })));
      inspector.append(button("2070", () => editor.setFixtureFields(fixture.id, { diameter: 2070 })));
    }
    inspector.append(button("Sizes", () => {
      const fields = [
        { name: "width", label: "Width mm", value: String(Math.round(fixture.width)) },
        { name: "depth", label: "Depth mm", value: String(Math.round(fixture.depth)) },
        { name: "affl", label: "Height AFFL mm", value: String(Math.round(fixture.affl)) },
      ];
      if (spec.heightLabel) fields.push({ name: "height", label: `${spec.heightLabel} mm`, value: String(Math.round(fixture.height)) });
      openForm(spec.label, fields, (values) => {
        editor.setFixtureFields(fixture.id, {
          width: parseMm(values.width ?? "") ?? fixture.width,
          depth: parseMm(values.depth ?? "") ?? fixture.depth,
          affl: parseMm(values.affl ?? "") ?? fixture.affl,
          height: values.height != null ? (parseMm(values.height) ?? fixture.height) : fixture.height,
        });
      });
    }));
  }
  const selected = editor.selection;
  if (selected.kind === "callout") {
    const callout = editor.plan.callouts.find((item) => item.id === selected.id);
    if (callout) {
      inspector.append(button("Edit", () => {
        openForm("Callout", [{ name: "text", label: "Note", value: callout.text, multiline: true }], (values) => {
          editor.setCalloutText(callout.id, values.text ?? "");
        });
      }));
    }
  }
  if (selected.kind === "text") {
    const note = editor.plan.notes.find((item) => item.id === selected.id);
    if (note) {
      inspector.append(button("Edit", () => {
        openForm("Text", [{ name: "text", label: "Text", value: note.text, multiline: true }], (values) => {
          editor.setNoteText(note.id, values.text ?? "");
        });
      }));
    }
  }
}

function unlockAllButton(): HTMLButtonElement {
  const control = document.createElement("button");
  control.type = "button";
  control.id = "unlock-all";
  control.className = "lock-btn";
  control.textContent = "Unlock all";
  control.addEventListener("click", (event) => {
    event.stopPropagation();
    editor.unlockAll();
  });
  return control;
}

function inspectorSignature(): string {
  const selection = editor.selection;
  if (selection.kind === "opening") return JSON.stringify(openingById(editor.plan, selection.id));
  if (selection.kind === "fixture") return JSON.stringify(fixtureById(editor.plan, selection.id));
  if (selection.kind === "room") {
    const room = roomById(editor.plan, selection.id);
    return JSON.stringify({ room, metrics: room && roomMetrics(editor.plan, room) });
  }
  if (selection.kind === "wall") {
    const wall = editor.plan.walls.find((item) => item.id === selection.id);
    return JSON.stringify(wall);
  }
  return JSON.stringify(selection);
}

function renderChrome(): void {
  const snap = editor.snapMm();
  snapReadout.textContent = `Snap ${snap} mm`;
  const hudText = editor.hudText();
  hud.textContent = hudText;
  liveReadout.hidden = !editor.hasDraft();
  liveReadout.textContent = hudText;
  const scaleMm = niceScaleMm(editor.view.pxPerMm);
  scaleBar.style.width = `${Math.max(24, scaleMm * editor.view.pxPerMm)}px`;
  scaleLabel.textContent = `${scaleMm} mm`;
  planSummary.textContent = editor.summary();
  planSummary.dataset.plan = JSON.stringify(editor.plan);
  stage.dataset.tool = editor.tool;
  stage.dataset.sheet = editor.sheet;
  stage.dataset.originX = String(editor.view.originX);
  stage.dataset.originY = String(editor.view.originY);
  stage.dataset.pxPerMm = String(editor.view.pxPerMm);
  stage.dataset.panning = editor.spacePan ? "true" : "false";
  phaseHint.textContent = editor.sheet === "proposed" ? "Proposed · new work in blue" : "Existing · red marks removal";
  undoButton.disabled = !editor.canUndo();
  redoButton.disabled = !editor.canRedo();
  deleteButton.disabled = editor.selection.kind === "none";
  document.querySelector<HTMLButtonElement>("#phase-existing")!.setAttribute("aria-pressed", String(editor.sheet === "existing"));
  document.querySelector<HTMLButtonElement>("#phase-proposed")!.setAttribute("aria-pressed", String(editor.sheet === "proposed"));
  for (const button of document.querySelectorAll<HTMLButtonElement>(".tool")) {
    button.setAttribute("aria-pressed", String(button.dataset.tool === editor.tool));
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>(".thick")) {
    button.setAttribute("aria-checked", String(Number(button.dataset.thickness) === editor.thickness));
  }
  syncFixtureSheet();
  const jobTypeButton = document.querySelector<HTMLButtonElement>("#job-type")!;
  jobTypeButton.textContent = editor.plan.jobType === "private" ? "Private" : "NDIS";
  if (current) {
    const title = sketchTitle(editor.plan);
    if (current.name !== title) current.name = title;
    projectName.textContent = title;
    projectName.title = title;
  }
}

const RECENT_KEY = "site-sketch.recent-fixtures";
let fixtureQuery = "";
let openCategory: string | null = null;
let ndisOpen = false;
let fixtureSignature = "";
let fixtureJob = "";

function syncFixtureSheet(): void {
  const sheet = document.querySelector<HTMLElement>("#palette")!;
  sheet.hidden = editor.tool !== "fixture";
  if (sheet.hidden) return;
  if (fixtureJob !== editor.plan.jobType) {
    fixtureJob = editor.plan.jobType;
    openCategory = null;
    ndisOpen = false;
  }
  const signature = `${fixtureJob}|${fixtureQuery}|${openCategory ?? ""}|${ndisOpen}|${readRecent().join(",")}`;
  if (signature !== fixtureSignature) {
    fixtureSignature = signature;
    paintFixtureSheet();
  }
  markPalette();
}

function paintFixtureSheet(): void {
  const job = editor.plan.jobType;
  const library = fixtureLibrary(job);
  const query = fixtureQuery.trim().toLowerCase();
  const main = document.querySelector<HTMLElement>("#palette-main")!;
  const extra = document.querySelector<HTMLElement>("#palette-extra")!;
  const toggle = document.querySelector<HTMLButtonElement>("#palette-ndis")!;
  paintRecent(job);
  if (query) {
    main.replaceChildren(searchResults(job, query));
    toggle.hidden = true;
    extra.hidden = true;
    return;
  }
  const drilled = openCategory?.startsWith("main:") ? openCategory.slice(5) : null;
  if (drilled) {
    const category = library.groups.flatMap((group) => group.categories).find((item) => item.id === drilled);
    main.replaceChildren(category ? sizeView(category, () => { openCategory = null; fixtureSignature = ""; syncFixtureSheet(); }) : document.createElement("div"));
    toggle.hidden = true;
    extra.hidden = true;
    return;
  }
  main.replaceChildren(...groupBlocks(library.groups, "main"));
  const showExtra = library.accessibility.length > 0;
  toggle.hidden = !showExtra;
  toggle.setAttribute("aria-expanded", String(ndisOpen && showExtra));
  extra.hidden = !showExtra || !ndisOpen;
  if (!showExtra || !ndisOpen) {
    extra.replaceChildren();
    return;
  }
  const extraDrilled = openCategory?.startsWith("extra:") ? openCategory.slice(6) : null;
  if (extraDrilled) {
    const category = library.accessibility.flatMap((group) => group.categories).find((item) => item.id === extraDrilled);
    extra.replaceChildren(category ? sizeView(category, () => { openCategory = null; ndisOpen = true; fixtureSignature = ""; syncFixtureSheet(); }) : document.createElement("div"));
    return;
  }
  extra.replaceChildren(...groupBlocks(library.accessibility, "extra"));
}

function paintRecent(job: JobType): void {
  const host = document.querySelector<HTMLElement>("#fixture-recent")!;
  const items = readRecent().map((key) => libraryItems(job).find((item) => item.key === key)).filter((item): item is PaletteItem => !!item);
  host.replaceChildren();
  if (items.length === 0) return;
  const label = document.createElement("span");
  label.className = "fixture-recent-label";
  label.textContent = "Recently used";
  const row = document.createElement("div");
  row.className = "fixture-recent-row";
  for (const item of items) row.append(recentChip(item));
  host.append(label, row);
}

function groupBlocks(groups: { heading: string; categories: LibraryCategory[] }[], section: "main" | "extra"): HTMLElement[] {
  const nodes: HTMLElement[] = [];
  for (const group of groups) {
    const heading = document.createElement("h3");
    heading.className = "fixture-heading";
    heading.textContent = group.heading;
    const grid = document.createElement("div");
    grid.className = "fixture-grid";
    for (const category of group.categories) grid.append(categoryTile(category, section));
    nodes.push(heading, grid);
  }
  return nodes;
}

function categoryTile(category: LibraryCategory, section: "main" | "extra"): HTMLButtonElement {
  const control = document.createElement("button");
  control.type = "button";
  control.className = "fixture-tile";
  control.append(fixtureIcon(category.id));
  const name = document.createElement("span");
  name.className = "fixture-tile-name";
  name.textContent = category.items.length === 1 ? category.items[0].label : category.label;
  const meta = document.createElement("span");
  meta.className = "fixture-tile-meta";
  meta.textContent = category.items.length === 1 ? variantDetail(category.items[0]) : `${category.items.length} sizes`;
  control.append(name, meta);
  control.setAttribute("aria-label", name.textContent ?? category.label);
  if (category.items.length === 1) {
    control.dataset.key = category.items[0].key;
    control.addEventListener("click", (event) => {
      event.stopPropagation();
      choosePaletteItem(category.items[0]);
    });
  } else {
    control.addEventListener("click", (event) => {
      event.stopPropagation();
      openCategory = `${section}:${category.id}`;
      fixtureSignature = "";
      syncFixtureSheet();
    });
  }
  return control;
}

function sizeView(category: LibraryCategory, back: () => void): HTMLElement {
  const wrap = document.createElement("div");
  const backButton = document.createElement("button");
  backButton.type = "button";
  backButton.className = "fixture-back";
  backButton.textContent = "All fixtures";
  backButton.addEventListener("click", (event) => {
    event.stopPropagation();
    back();
  });
  const heading = document.createElement("h3");
  heading.className = "fixture-heading";
  heading.textContent = category.label;
  const list = document.createElement("div");
  list.className = "size-list";
  for (const item of category.items) list.append(sizeCard(item));
  wrap.append(backButton, heading, list);
  return wrap;
}

function sizeCard(item: PaletteItem, ndis = false): HTMLButtonElement {
  const control = document.createElement("button");
  control.type = "button";
  control.className = "size-card";
  control.dataset.key = item.key;
  const title = document.createElement("strong");
  title.textContent = item.label;
  const detail = document.createElement("small");
  detail.textContent = ndis ? `${variantDetail(item)} · NDIS` : variantDetail(item);
  control.setAttribute("aria-label", item.label);
  control.append(title, detail);
  control.addEventListener("click", (event) => {
    event.stopPropagation();
    choosePaletteItem(item);
  });
  return control;
}

function recentChip(item: PaletteItem): HTMLButtonElement {
  const control = document.createElement("button");
  control.type = "button";
  control.className = "recent-chip";
  control.dataset.key = item.key;
  control.textContent = item.label;
  control.addEventListener("click", (event) => {
    event.stopPropagation();
    choosePaletteItem(item);
  });
  return control;
}

function searchResults(job: JobType, query: string): HTMLElement {
  const wrap = document.createElement("div");
  const tokens = query.split(/\s+/).filter(Boolean);
  const accessibility = new Set(fixtureLibrary(job).accessibility.flatMap((group) => group.categories.flatMap((category) => category.items.map((item) => item.key))));
  const matches = libraryItems(job).filter((item) => {
    const hay = `${item.label} ${variantDetail(item)} ${item.kind ?? ""} ${item.tool ?? ""}`.toLowerCase();
    return tokens.every((token) => hay.includes(token));
  });
  if (matches.length === 0) {
    const empty = document.createElement("p");
    empty.className = "fixture-empty";
    empty.textContent = "No fixtures match.";
    wrap.append(empty);
    return wrap;
  }
  const list = document.createElement("div");
  list.className = "size-list";
  for (const item of matches) list.append(sizeCard(item, accessibility.has(item.key)));
  wrap.append(list);
  return wrap;
}

function choosePaletteItem(item: PaletteItem): void {
  rememberRecent(item.key);
  editor.setPaletteItem(item);
}

function readRecent(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((key) => typeof key === "string").slice(0, 8) : [];
  } catch {
    return [];
  }
}

function rememberRecent(key: string): void {
  const next = [key, ...readRecent().filter((item) => item !== key)].slice(0, 8);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Private browsing can refuse storage. The sheet still works.
  }
  fixtureSignature = "";
}

function markPalette(): void {
  for (const control of document.querySelectorAll<HTMLButtonElement>("#palette [data-key]")) {
    control.setAttribute("aria-pressed", String(palettePressed(control.dataset.key ?? "")));
  }
}

function palettePressed(key: string): boolean {
  const item = libraryItems(editor.plan.jobType).find((entry) => entry.key === key);
  if (!item) return false;
  if (item.tool) return editor.tool === item.tool;
  if (editor.tool !== "fixture" || item.kind !== editor.fixtureKind) return false;
  if (item.diameter && item.diameter !== editor.turningDiameter) return false;
  if (item.width != null && item.width !== editor.fixtureWidth) return false;
  if ((item.screen === true) !== editor.fixtureScreen) return false;
  return true;
}

function fixtureIcon(id: string): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 32 32");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = FIXTURE_ICONS[id] ?? FIXTURE_ICONS.generic;
  return svg;
}

const FIXTURE_ICONS: Record<string, string> = {
  toilet: `<rect x="9" y="3" width="14" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.6"/><ellipse cx="16" cy="20" rx="8" ry="7" fill="none" stroke="currentColor" stroke-width="1.6"/>`,
  basin: `<ellipse cx="16" cy="18" rx="10" ry="7" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M16 6v6M12 8h8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>`,
  vanity: `<rect x="4" y="10" width="24" height="14" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.6"/><ellipse cx="16" cy="17" rx="6" ry="4" fill="none" stroke="currentColor" stroke-width="1.4"/>`,
  shower: `<rect x="6" y="6" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 8l16 16M8 16l8 8M16 8l8 8" fill="none" stroke="currentColor" stroke-width="1.1"/><circle cx="16" cy="16" r="1.4" fill="currentColor"/>`,
  bath: `<rect x="4" y="9" width="24" height="14" rx="6" fill="none" stroke="currentColor" stroke-width="1.6"/>`,
  door: `<path d="M8 26V6h10v20" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M18 26A10 10 0 0 0 18 6" fill="none" stroke="currentColor" stroke-width="1.4"/>`,
  slider: `<rect x="4" y="10" width="14" height="12" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M18 16h8M22 12l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.5"/>`,
  window: `<rect x="5" y="7" width="22" height="18" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M5 16h22M16 7v18" stroke="currentColor" stroke-width="1.3"/>`,
  grab: `<path d="M6 18h20" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><circle cx="8" cy="18" r="2.2" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="24" cy="18" r="2.2" fill="none" stroke="currentColor" stroke-width="1.4"/>`,
  towel: `<path d="M7 12h18M7 20h18" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M9 9v14M23 9v14" stroke="currentColor" stroke-width="1.4"/>`,
  hook: `<path d="M12 6h8v6a4 4 0 0 1-8 0" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M16 16v8" stroke="currentColor" stroke-width="1.6"/>`,
  roll: `<circle cx="16" cy="16" r="6" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 22h16" stroke="currentColor" stroke-width="1.5"/>`,
  curtain: `<path d="M6 8h20" stroke="currentColor" stroke-width="1.6"/><path d="M8 8c2 6 2 10 0 16M16 8c2 6 2 10 0 16M24 8c-2 6-2 10 0 16" fill="none" stroke="currentColor" stroke-width="1.3"/>`,
  turning: `<circle cx="16" cy="16" r="9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2.5 2"/>`,
  mirror: `<rect x="8" y="4" width="16" height="24" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 10h8" stroke="currentColor" stroke-width="1.3"/>`,
  niche: `<path d="M6 6h6v20H6M26 6h-6v20h6" fill="none" stroke="currentColor" stroke-width="1.6"/><rect x="12" y="11" width="8" height="10" fill="none" stroke="currentColor" stroke-width="1.4"/>`,
  gpo: `<circle cx="16" cy="16" r="8" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="13" cy="15" r="1.2" fill="currentColor"/><circle cx="19" cy="15" r="1.2" fill="currentColor"/>`,
  switch: `<rect x="10" y="6" width="12" height="20" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M16 12v6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>`,
  exhaust: `<circle cx="16" cy="16" r="9" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M16 8v8l5 3" fill="none" stroke="currentColor" stroke-width="1.4"/>`,
  light: `<circle cx="16" cy="16" r="6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M16 4v3M16 25v3M4 16h3M25 16h3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>`,
  generic: `<rect x="6" y="6" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6"/>`,
};

function button(text: string, onClick: () => void, id?: string): HTMLButtonElement {
  const control = document.createElement("button");
  control.type = "button";
  control.textContent = text;
  if (id) control.id = id;
  control.addEventListener("click", (event) => {
    event.stopPropagation();
    onClick();
  });
  return control;
}

function openDimension(target: DimTarget, mm: number): void {
  const title = target.kind === "room-width" ? "Room width" : target.kind === "room-depth" ? "Room depth" : target.kind === "opening" ? "Opening width" : "Wall length";
  const min = target.kind === "opening" ? 100 : 10;
  const max = target.kind === "opening" ? 10000 : 1_000_000;
  openNumber(title, mm, min, max, (value) => editor.applyDimension(target, value));
}

function openNumber(title: string, mm: number, min: number, max: number, commit: (mm: number) => void): void {
  dimensionCommit = commit;
  dimensionMin = min;
  dimensionMax = max;
  dimTitle.textContent = title;
  dimInput.value = String(Math.round(mm));
  dimError.textContent = "";
  dimLayer.hidden = false;
  dimInput.focus();
  dimInput.select();
}

function closeDimension(): void {
  dimensionCommit = null;
  dimLayer.hidden = true;
  dimError.textContent = "";
}

function commitDimension(): void {
  if (!dimensionCommit) return;
  const value = parseMm(dimInput.value);
  if (value === null || value < dimensionMin || value > dimensionMax) {
    dimError.textContent = `Enter a size from ${dimensionMin} to ${dimensionMax} mm.`;
    dimInput.focus();
    return;
  }
  const commit = dimensionCommit;
  closeDimension();
  commit(value);
  stage.focus();
}

type FormField = { name: string; label: string; value: string; multiline?: boolean };

function openForm(title: string, fields: FormField[], save: (values: Record<string, string>) => void): void {
  formSave = save;
  formSaved = false;
  formTitle.textContent = title;
  formError.textContent = "";
  formFields.replaceChildren();
  for (const field of fields) {
    const row = document.createElement("label");
    row.className = "form-row";
    const span = document.createElement("span");
    span.textContent = field.label;
    const input = field.multiline ? document.createElement("textarea") : document.createElement("input");
    input.name = field.name;
    input.value = field.value;
    if (input instanceof HTMLInputElement && /mm|height|affl|ceiling|width|depth|sill|head/i.test(field.label)) input.inputMode = "decimal";
    row.append(span, input);
    formFields.append(row);
  }
  formLayer.hidden = false;
  const first = formFields.querySelector("input, textarea");
  if (first instanceof HTMLElement) first.focus();
}

function openPending(pending: Pending): void {
  formLayer.dataset.mode = "pending";
  if (pending.kind === "callout") {
    openForm("Callout", [{ name: "text", label: "Note", value: "", multiline: true }], (values) => editor.commitPending(values.text ?? ""));
  } else {
    openForm("Text", [{ name: "text", label: "Text", value: "", multiline: true }], (values) => editor.commitPending(values.text ?? ""));
  }
}

function openJob(): void {
  const meta = editor.plan.meta;
  formLayer.dataset.mode = "job";
  openForm("Job", [
    { name: "project", label: "Project", value: meta.project },
    { name: "client", label: "Client", value: meta.client },
    { name: "address", label: "Address", value: meta.address, multiline: true },
    { name: "drawnBy", label: "Drawn by", value: meta.drawnBy },
    { name: "date", label: "Date", value: meta.date },
    { name: "revision", label: "Revision", value: meta.revision },
    { name: "notes", label: "Notes", value: meta.notes, multiline: true },
  ], (values) => {
    const next: PlanMeta = {
      project: values.project ?? "",
      client: values.client ?? "",
      address: values.address ?? "",
      drawnBy: values.drawnBy ?? "",
      date: values.date ?? "",
      revision: values.revision ?? "",
      notes: values.notes ?? "",
    };
    editor.setPlanMeta(next);
  });
}

function closeForm(silent = false): void {
  const pending = formLayer.dataset.mode === "pending" && !formSaved && !silent;
  formLayer.hidden = true;
  formLayer.dataset.mode = "";
  formSave = null;
  if (pending) editor.cancelPending();
  formSaved = false;
}

function commitForm(): void {
  if (!formSave) return;
  const values: Record<string, string> = {};
  for (const field of formFields.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")) {
    values[field.name] = field.value;
  }
  const save = formSave;
  formSaved = true;
  closeForm();
  save(values);
  stage.focus();
}

async function exportPdf(): Promise<void> {
  if (!current) return;
  try {
    await flushSave();
    const blob = await planToPdfBlob(editor.plan);
    await saveFile(blob, `${fileStem(current.name)}.pdf`);
    if (current) drive.notePdf(current, blob);
  } catch (error) {
    saveState.textContent = error instanceof Error ? error.message : "PDF failed";
  }
}

async function exportJson(): Promise<void> {
  if (!current) return;
  const blob = new Blob([JSON.stringify(editor.plan, null, 2)], { type: "application/json" });
  await saveFile(blob, `${fileStem(current.name)}.json`);
}

function onPointerDown(event: PointerEvent): void {
  if (!dimLayer.hidden || !formLayer.hidden) return;
  event.preventDefault();
  try {
    canvas.setPointerCapture(event.pointerId);
  } catch {
    // Dispatched test events have no browser pointer to capture.
  }
  editor.pointerDown(toPointer(event));
}

function onPointerMove(event: PointerEvent): void {
  editor.pointerMove(toPointer(event));
}

function onPointerUp(event: PointerEvent): void {
  editor.pointerUp(toPointer(event));
  void flushSave();
}

function onWheel(event: WheelEvent): void {
  event.preventDefault();
  const rect = canvas.getBoundingClientRect();
  const dy = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaMode === 2 ? event.deltaY * 800 : event.deltaY;
  editor.wheel(event.clientX - rect.left, event.clientY - rect.top, dy);
}

function toPointer(event: PointerEvent): PointerInput {
  const rect = canvas.getBoundingClientRect();
  return {
    pointerId: event.pointerId,
    pointerType: event.pointerType,
    button: event.button,
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
    altKey: event.altKey,
  };
}

function onKeyDown(event: KeyboardEvent): void {
  if (isTyping(event.target)) {
    if (event.key === "Escape") {
      closeDimension();
      closeForm();
    }
    return;
  }
  if (event.key === " " && event.target === document.body) event.preventDefault();
  if (event.code === "Space") editor.spacePan = true;
  const meta = event.metaKey || event.ctrlKey;
  if (meta && event.key.toLowerCase() === "z") {
    event.preventDefault();
    if (event.shiftKey) editor.redo();
    else editor.undo();
    return;
  }
  if (meta && event.key.toLowerCase() === "y") {
    event.preventDefault();
    editor.redo();
    return;
  }
  if (event.key === "Escape") {
    closeDimension();
    closeForm();
    return;
  }
  if (event.key === "Delete" || event.key === "Backspace") {
    event.preventDefault();
    editor.deleteSelection();
    return;
  }
  const tool = KEYS[event.key.toLowerCase()];
  if (tool) editor.setTool(tool);
}

function onKeyUp(event: KeyboardEvent): void {
  if (event.code === "Space") editor.spacePan = false;
  stage.dataset.panning = "false";
}

function isTool(value: string | undefined): value is Tool {
  return !!value && TOOLS.includes(value as Tool);
}

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
}

function scheduleSave(): void {
  if (!current || suppressSave) return;
  saveState.textContent = "Saving…";
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    saveQueue = saveQueue.then(writeCurrent).catch(() => {
      saveState.textContent = "Not saved";
    });
  }, 200);
}

function flushSave(): Promise<void> {
  window.clearTimeout(saveTimer);
  if (!current || suppressSave) return saveQueue;
  saveState.textContent = "Saving…";
  saveQueue = saveQueue.then(writeCurrent).catch(() => {
    saveState.textContent = "Not saved";
  });
  return saveQueue;
}

async function writeCurrent(): Promise<void> {
  if (!current) return;
  current.plan = editor.plan;
  current.view = { ...editor.view };
  current.sheet = editor.sheet;
  current.updatedAt = Date.now();
  const copy = structuredClone(current);
  await putProject(copy);
  const listed = projects.find((project) => project.id === copy.id);
  if (listed) {
    listed.plan = copy.plan;
    listed.view = copy.view;
    listed.sheet = copy.sheet;
    listed.updatedAt = copy.updatedAt;
    listed.name = copy.name;
  }
  saveState.textContent = "Saved";
  drive.noteSaved(copy);
}

function sanitizeView(view: View | undefined): View | null {
  if (!view) return null;
  if (!Number.isFinite(view.originX) || !Number.isFinite(view.originY) || !(view.pxPerMm > 0)) return null;
  return { originX: view.originX, originY: view.originY, pxPerMm: view.pxPerMm };
}

function nextSketchName(existing: Project[]): string {
  const names = new Set(existing.map((project) => project.name));
  let index = 1;
  while (names.has(`Sketch ${index}`)) index += 1;
  return `Sketch ${index}`;
}

function formatWhen(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(timestamp);
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}
