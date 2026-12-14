import { deleteProject, listProjects, putProject } from "./db";
import { createDriveClient } from "./drive-client";
import { DRIVE_IDLE_MS, driveConfigured } from "./drive-config";
import { createGoogleAuth } from "./google-auth";
import {
  DriveAuthError,
  DriveCancelledError,
  DriveLoadError,
  DriveOfflineError,
  DrivePopupError,
  driveStatusText,
  driveSummary,
  emptyDriveState,
  enqueueJob,
  parseDriveState,
  syncDrive,
  type DrivePersisted,
} from "./drive-sync";
import type { Project } from "./types";

const STORAGE_KEY = "site-sketch:drive";

export type DriveBackup = {
  syncOnOpen(): Promise<void>;
  noteSaved(project: Project): void;
  noteDeleted(id: string): void;
  notePdf(project: Project, blob: Blob): void;
  flushNow(): Promise<void>;
};

export function createDriveBackup(hooks: {
  beforeSync?: () => Promise<void>;
  renderPdf?: (project: Project) => Promise<Uint8Array | null>;
  onImported?: (project: Project) => void;
  onDeleted?: (id: string) => void;
} = {}): DriveBackup {
  const panel = required<HTMLElement>("#drive-panel");
  const summary = required<HTMLElement>("#drive-summary");
  const connectBtn = required<HTMLButtonElement>("#drive-connect");
  const backupBtn = required<HTMLButtonElement>("#drive-backup");
  const disconnectBtn = required<HTMLButtonElement>("#drive-disconnect");
  const banner = required<HTMLElement>("#drive-banner");
  const reconnectBtn = required<HTMLButtonElement>("#drive-reconnect");
  const driveStatus = required<HTMLElement>("#drive-status");

  const auth = createGoogleAuth();
  const client = createDriveClient(auth);
  let persisted = load();
  let syncing = false;
  let scheduled = false;
  let needsReconnect = false;
  let unreachable = false;
  let notice: string | null = null;
  let flushing = 0;
  let timer = 0;
  let tail: Promise<void> = Promise.resolve();
  const jsonPending = new Set<string>();
  const pdfPending = new Set<string>();
  const pdfBodies = new Map<string, Uint8Array>();
  const extraTombstones: Record<string, number> = {};

  connectBtn.addEventListener("click", () => void connect());
  reconnectBtn.addEventListener("click", () => void connect());
  backupBtn.addEventListener("click", () => void backupNow());
  disconnectBtn.addEventListener("click", () => disconnect());
  window.addEventListener("online", () => {
    unreachable = false;
    if (persisted.connected) void runSerialized(() => flush({ includeAllPdfs: false }));
    else paint();
  });
  window.addEventListener("offline", () => {
    unreachable = true;
    paint();
    if (persisted.connected) void runSerialized(() => flush({ includeAllPdfs: false }));
  });

  paint();

  function connect(): Promise<void> {
    return runSerialized(async () => {
      if (!driveConfigured()) return;
      notice = null;
      syncing = true;
      paint();
      try {
        await auth.connect();
        persisted.connected = true;
        needsReconnect = false;
        unreachable = false;
        save();
        syncing = false;
        await flush({ includeAllPdfs: false });
      } catch (error) {
        applyFailure(error);
      } finally {
        syncing = false;
        paint();
      }
    });
  }

  function backupNow(): Promise<void> {
    if (!persisted.connected || needsReconnect) return connect();
    window.clearTimeout(timer);
    scheduled = false;
    return runSerialized(() => flush({ includeAllPdfs: true }));
  }

  function disconnect(): void {
    for (const id of jsonPending) persisted.queue = enqueueJob(persisted.queue, { projectId: id, kind: "json" });
    for (const id of pdfPending) persisted.queue = enqueueJob(persisted.queue, { projectId: id, kind: "pdf" });
    jsonPending.clear();
    pdfPending.clear();
    auth.disconnect();
    persisted.connected = false;
    needsReconnect = false;
    unreachable = false;
    notice = null;
    scheduled = false;
    window.clearTimeout(timer);
    save();
    paint();
  }

  function noteSaved(project: Project): void {
    if (!active()) return;
    jsonPending.add(project.id);
    if (flushing > 0) return;
    if (!navigator.onLine) {
      void runSerialized(() => flush({ includeAllPdfs: false }));
      return;
    }
    window.clearTimeout(timer);
    scheduled = true;
    timer = window.setTimeout(() => {
      scheduled = false;
      void runSerialized(() => flush({ includeAllPdfs: false }));
    }, DRIVE_IDLE_MS);
    paint();
  }

  function noteDeleted(id: string): void {
    const at = Date.now();
    extraTombstones[id] = at;
    persisted.tombstones[id] = at;
    persisted.queue = persisted.queue.filter((job) => job.projectId !== id);
    delete persisted.links[id];
    jsonPending.delete(id);
    pdfPending.delete(id);
    pdfBodies.delete(id);
    save();
    paint();
  }

  function notePdf(project: Project, blob: Blob): void {
    if (!active()) return;
    void blob.arrayBuffer().then((buffer) => {
      pdfBodies.set(project.id, new Uint8Array(buffer));
      pdfPending.add(project.id);
      window.clearTimeout(timer);
      scheduled = false;
      void runSerialized(() => flush({ includeAllPdfs: false }));
    });
  }

  function syncOnOpen(): Promise<void> {
    return runSerialized(async () => {
      paint();
      if (!driveConfigured() || !persisted.connected) return;
      if (!navigator.onLine) {
        unreachable = true;
        paint();
        return;
      }
      syncing = true;
      paint();
      try {
        await auth.silent();
        needsReconnect = false;
        unreachable = false;
        syncing = false;
        await flush({ includeAllPdfs: false });
      } catch (error) {
        applyFailure(error);
      } finally {
        syncing = false;
        paint();
      }
    });
  }

  function flushNow(): Promise<void> {
    window.clearTimeout(timer);
    scheduled = false;
    return runSerialized(() => flush({ includeAllPdfs: false }));
  }

  async function flush(options: { includeAllPdfs: boolean }): Promise<void> {
    if (!driveConfigured() || !persisted.connected) {
      paint();
      return;
    }
    flushing += 1;
    syncing = true;
    paint();
    try {
      if (hooks.beforeSync) await hooks.beforeSync();
      window.clearTimeout(timer);
      scheduled = false;
      const pendingJson = [...jsonPending];
      const pendingPdf = [...pdfPending];
      jsonPending.clear();
      pdfPending.clear();
      const result = await syncDrive({
        client,
        state: persisted,
        local: await listProjects(),
        online: navigator.onLine,
        pendingJson,
        pendingPdf,
        pdfBodies,
        includeAllPdfs: options.includeAllPdfs,
        readPdf: hooks.renderPdf,
      });
      const during = { ...extraTombstones };
      for (const id of Object.keys(during)) delete extraTombstones[id];
      for (const [id, at] of Object.entries(persisted.tombstones)) {
        if ((result.state.tombstones[id] ?? 0) < at) result.state.tombstones[id] = at;
      }
      for (const [id, at] of Object.entries(during)) {
        result.state.tombstones[id] = Math.max(result.state.tombstones[id] ?? 0, at);
        result.state.queue = result.state.queue.filter((job) => job.projectId !== id);
        delete result.state.links[id];
        result.imported = result.imported.filter((project) => project.id !== id || project.updatedAt > at);
      }
      persisted = result.state;
      save();
      unreachable = result.offline;
      if (result.needsReconnect) needsReconnect = true;
      else if (!result.offline && !result.error) needsReconnect = false;
      notice = result.error;
      for (const id of result.uploadedPdf) pdfBodies.delete(id);
      for (const project of result.imported) {
        const deletedAt = persisted.tombstones[project.id];
        if (deletedAt != null && project.updatedAt <= deletedAt) continue;
        await putProject(project);
        if (persisted.tombstones[project.id] != null && project.updatedAt <= persisted.tombstones[project.id]) {
          await deleteProject(project.id);
          hooks.onDeleted?.(project.id);
          continue;
        }
        hooks.onImported?.(project);
      }
    } catch (error) {
      applyFailure(error);
    } finally {
      flushing -= 1;
      syncing = false;
      if (jsonPending.size > 0 || pdfPending.size > 0) {
        if (!navigator.onLine) void runSerialized(() => flush({ includeAllPdfs: false }));
        else {
          scheduled = true;
          timer = window.setTimeout(() => {
            scheduled = false;
            void runSerialized(() => flush({ includeAllPdfs: false }));
          }, DRIVE_IDLE_MS);
        }
      }
      paint();
    }
  }

  function applyFailure(error: unknown): void {
    if (error instanceof DriveCancelledError) {
      notice = error.message;
      return;
    }
    if (error instanceof DrivePopupError || error instanceof DriveLoadError) {
      notice = error.message;
      return;
    }
    if (error instanceof DriveAuthError) {
      needsReconnect = persisted.connected;
      notice = persisted.connected ? null : error.message;
      return;
    }
    if (error instanceof DriveOfflineError) {
      unreachable = true;
      return;
    }
    notice = error instanceof Error ? error.message : "Drive backup failed.";
  }

  function paint(): void {
    const configured = driveConfigured();
    const online = navigator.onLine && !unreachable;
    const queued = persisted.queue.length + jsonPending.size + pdfPending.size;
    const status = driveStatusText({
      connected: configured && persisted.connected,
      online,
      syncing,
      scheduled,
      needsReconnect,
      queued,
      lastBackupAt: persisted.lastBackupAt,
    });
    panel.hidden = !configured;
    summary.textContent = driveSummary({
      connected: persisted.connected,
      online,
      syncing,
      scheduled,
      needsReconnect,
      lastBackupAt: persisted.lastBackupAt,
      notice,
    });
    const showConnect = !persisted.connected || needsReconnect;
    connectBtn.hidden = !showConnect;
    connectBtn.textContent = needsReconnect && persisted.connected ? "Reconnect Drive" : "Connect Google Drive";
    backupBtn.hidden = !persisted.connected || needsReconnect;
    disconnectBtn.hidden = !persisted.connected;
    connectBtn.disabled = syncing;
    backupBtn.disabled = syncing;
    disconnectBtn.disabled = syncing;
    banner.hidden = !configured || !needsReconnect;
    if (!status) {
      driveStatus.hidden = true;
      driveStatus.textContent = "";
      delete driveStatus.dataset.state;
    } else {
      driveStatus.hidden = false;
      driveStatus.textContent = `· ${status}`;
      driveStatus.dataset.state = status.startsWith("Drive ✓") ? "ok" : !online || needsReconnect ? "warn" : "wait";
    }
    panel.dataset.state = !persisted.connected ? "disconnected" : needsReconnect ? "reconnect" : !online ? "offline" : "connected";
  }

  function active(): boolean {
    return driveConfigured() && persisted.connected;
  }

  function runSerialized(task: () => Promise<void>): Promise<void> {
    const run = tail.then(task, task);
    tail = run.then(() => undefined, () => undefined);
    return run;
  }

  function save(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(persisted));
    } catch {
      // Private browsing can refuse storage. Backup still runs until the page closes.
    }
  }

  return { syncOnOpen, noteSaved, noteDeleted, notePdf, flushNow };
}

function load(): DrivePersisted {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyDriveState();
    return parseDriveState(JSON.parse(raw) as unknown);
  } catch {
    return emptyDriveState();
  }
}

function required<T extends Element>(selector: string): T {
  const node = document.querySelector<T>(selector);
  if (!node) throw new Error(`Missing ${selector}`);
  return node;
}
