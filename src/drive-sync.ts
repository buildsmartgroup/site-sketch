import { sanitizePlan } from "./plan";
import type { Project, View } from "./types";
import { PROP_KIND, PROP_PROJECT, PROP_UPDATED } from "./drive-config";

export class DriveAuthError extends Error {
  constructor(message = "Google Drive needs a fresh sign-in.") {
    super(message);
    this.name = "DriveAuthError";
  }
}

export class DriveOfflineError extends Error {
  constructor(message = "Google Drive is unreachable.") {
    super(message);
    this.name = "DriveOfflineError";
  }
}

export class DriveCancelledError extends Error {
  constructor() {
    super("Sign-in was cancelled.");
    this.name = "DriveCancelledError";
  }
}

export class DrivePopupError extends Error {
  constructor() {
    super("The sign-in window was blocked. Allow pop-ups, or open Site Sketch in Safari and try again.");
    this.name = "DrivePopupError";
  }
}

export class DriveLoadError extends Error {
  constructor() {
    super("Google sign-in could not be loaded.");
    this.name = "DriveLoadError";
  }
}

export class DriveRequestError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Drive backup failed (${status}).`);
    this.name = "DriveRequestError";
    this.status = status;
  }
}

export type DriveLink = {
  jsonFileId?: string;
  pdfFileId?: string;
  remoteUpdatedAt?: number;
};

export type DriveJob = {
  projectId: string;
  kind: "json" | "pdf";
};

export type DrivePersisted = {
  connected: boolean;
  folderId: string | null;
  lastBackupAt: number | null;
  links: Record<string, DriveLink>;
  queue: DriveJob[];
  tombstones: Record<string, number>;
};

export type ListedFile = {
  id: string;
  name?: string;
  appProperties?: Record<string, string>;
};

export type RemoteSketch = {
  projectId: string;
  updatedAt: number;
  jsonFileId?: string;
  pdfFileId?: string;
};

export type DriveClient = {
  ensureFolder(existingId: string | null): Promise<string>;
  listFiles(folderId: string): Promise<ListedFile[]>;
  upload(args: {
    folderId: string;
    fileId?: string;
    name: string;
    mimeType: string;
    body: Blob;
    appProperties: Record<string, string>;
  }): Promise<{ id: string }>;
  download(fileId: string): Promise<unknown>;
};

export type SyncResult = {
  state: DrivePersisted;
  imported: Project[];
  uploadedJson: string[];
  uploadedPdf: string[];
  needsReconnect: boolean;
  offline: boolean;
  error: string | null;
};

export function emptyDriveState(): DrivePersisted {
  return {
    connected: false,
    folderId: null,
    lastBackupAt: null,
    links: {},
    queue: [],
    tombstones: {},
  };
}

export function parseDriveState(raw: unknown): DrivePersisted {
  const empty = emptyDriveState();
  if (!raw || typeof raw !== "object") return empty;
  const row = raw as Partial<DrivePersisted>;
  return {
    connected: row.connected === true,
    folderId: typeof row.folderId === "string" && row.folderId ? row.folderId : null,
    lastBackupAt: typeof row.lastBackupAt === "number" && Number.isFinite(row.lastBackupAt) ? row.lastBackupAt : null,
    links: parseLinks(row.links),
    queue: parseQueue(row.queue),
    tombstones: parseTombstones(row.tombstones),
  };
}

export function enqueueJob(queue: DriveJob[], job: DriveJob): DriveJob[] {
  const rest = queue.filter((item) => item.projectId !== job.projectId || item.kind !== job.kind);
  return [...rest, job];
}

export function driveFileName(name: string, id: string, kind: "json" | "pdf"): string {
  const short = id.replace(/-/g, "").slice(0, 8) || "sketch";
  const clean = name.trim().replace(/[\u0000-\u001f\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Sketch";
  return kind === "json" ? `${clean} (${short}).sitesketch.json` : `${clean} (${short}).pdf`;
}

export function formatBackupClock(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export function formatBackupWhen(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(timestamp);
}

export function driveStatusText(input: {
  connected: boolean;
  online: boolean;
  syncing: boolean;
  scheduled: boolean;
  needsReconnect: boolean;
  queued: number;
  lastBackupAt: number | null;
}): string | null {
  if (!input.connected) return null;
  if (input.needsReconnect) return "Reconnect Drive";
  if (!input.online) return "Drive offline, will sync";
  if (input.syncing || input.scheduled || input.queued > 0) return "Drive…";
  if (input.lastBackupAt != null) return `Drive ✓ ${formatBackupClock(input.lastBackupAt)}`;
  return "Drive connected";
}

export function driveSummary(input: {
  connected: boolean;
  online: boolean;
  syncing: boolean;
  scheduled: boolean;
  needsReconnect: boolean;
  lastBackupAt: number | null;
  notice: string | null;
}): string {
  if (input.notice) return input.notice;
  if (input.needsReconnect) return "Sign-in expired. Tap Reconnect Drive to keep backing up.";
  if (!input.connected) return "Not connected. Sketches stay on this iPad until you connect.";
  if (!input.online) return "Connected · offline, will sync";
  if (input.syncing) return "Backing up…";
  if (input.scheduled) return "Connected · backup in a moment";
  if (input.lastBackupAt != null) return `Connected · last backup ${formatBackupWhen(input.lastBackupAt)}`;
  return "Connected · waiting for the first backup";
}

export function indexRemote(files: ListedFile[]): RemoteSketch[] {
  const map = new Map<string, RemoteSketch>();
  for (const file of files) {
    const props = file.appProperties ?? {};
    const projectId = props[PROP_PROJECT];
    const kind = props[PROP_KIND];
    if (!projectId || (kind !== "json" && kind !== "pdf")) continue;
    let row = map.get(projectId);
    if (!row) {
      row = { projectId, updatedAt: 0 };
      map.set(projectId, row);
    }
    if (kind === "pdf") {
      row.pdfFileId = file.id;
      continue;
    }
    const updatedAt = Number(props[PROP_UPDATED]);
    const stamp = Number.isFinite(updatedAt) ? updatedAt : 0;
    if (!row.jsonFileId || stamp >= row.updatedAt) {
      row.jsonFileId = file.id;
      row.updatedAt = stamp;
    }
  }
  return [...map.values()];
}

export type DownloadPlan = {
  projectId: string;
  jsonFileId: string;
  pdfFileId?: string;
  remoteUpdatedAt: number;
};

export type UploadPlan = {
  projectId: string;
  jsonFileId?: string;
  pdfFileId?: string;
};

/** Newer `updatedAt` wins. A local delete records a tombstone and does not remove the Drive file. */
export function planMerge(input: {
  local: { id: string; updatedAt: number }[];
  remote: RemoteSketch[];
  tombstones: Record<string, number>;
}): { download: DownloadPlan[]; upload: UploadPlan[] } {
  const localById = new Map(input.local.map((item) => [item.id, item]));
  const remoteById = new Map(input.remote.map((item) => [item.projectId, item]));
  const download: DownloadPlan[] = [];

  for (const remote of input.remote) {
    if (!remote.jsonFileId) continue;
    const local = localById.get(remote.projectId);
    if (!local) {
      const deletedAt = input.tombstones[remote.projectId];
      if (deletedAt != null && remote.updatedAt <= deletedAt) continue;
      download.push({
        projectId: remote.projectId,
        jsonFileId: remote.jsonFileId,
        pdfFileId: remote.pdfFileId,
        remoteUpdatedAt: remote.updatedAt,
      });
      continue;
    }
    if (remote.updatedAt > local.updatedAt) {
      download.push({
        projectId: remote.projectId,
        jsonFileId: remote.jsonFileId,
        pdfFileId: remote.pdfFileId,
        remoteUpdatedAt: remote.updatedAt,
      });
    }
  }

  const downloading = new Set(download.map((item) => item.projectId));
  const upload: UploadPlan[] = [];
  for (const local of input.local) {
    if (downloading.has(local.id)) continue;
    const remote = remoteById.get(local.id);
    if (!remote?.jsonFileId || local.updatedAt > remote.updatedAt) {
      upload.push({
        projectId: local.id,
        jsonFileId: remote?.jsonFileId,
        pdfFileId: remote?.pdfFileId,
      });
    }
  }
  return { download, upload };
}

export function parseStoredProject(data: unknown): Project | null {
  if (!data || typeof data !== "object") return null;
  const row = data as Record<string, unknown>;
  if (typeof row.id !== "string" || row.id.length === 0 || row.id.length > 80) return null;
  if (typeof row.name !== "string" || row.name.trim().length === 0) return null;
  if (typeof row.createdAt !== "number" || !Number.isFinite(row.createdAt)) return null;
  if (typeof row.updatedAt !== "number" || !Number.isFinite(row.updatedAt)) return null;
  if (!row.plan || typeof row.plan !== "object") return null;
  const planRecord = row.plan as Record<string, unknown>;
  if ((planRecord.version !== 1 && planRecord.version !== 2) || planRecord.units !== "mm") return null;
  const project: Project = {
    id: row.id,
    name: row.name.trim().slice(0, 80),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    plan: sanitizePlan(row.plan),
  };
  if (row.sheet === "existing" || row.sheet === "proposed") project.sheet = row.sheet;
  const view = parseView(row.view);
  if (view) project.view = view;
  return project;
}

export async function syncDrive(options: {
  client: DriveClient;
  state: DrivePersisted;
  local: Project[];
  online: boolean;
  now?: number;
  pendingJson?: readonly string[];
  pendingPdf?: readonly string[];
  pdfBodies?: ReadonlyMap<string, Uint8Array>;
  includeAllPdfs?: boolean;
  readPdf?: (project: Project) => Promise<Uint8Array | null>;
}): Promise<SyncResult> {
  const now = options.now ?? Date.now();
  const state = cloneState(options.state);
  const localById = new Map(options.local.map((project) => [project.id, project]));
  for (const project of options.local) delete state.tombstones[project.id];
  for (const id of options.pendingJson ?? []) {
    if (localById.has(id)) state.queue = enqueueJob(state.queue, { projectId: id, kind: "json" });
  }
  for (const id of options.pendingPdf ?? []) {
    if (localById.has(id)) state.queue = enqueueJob(state.queue, { projectId: id, kind: "pdf" });
  }

  const emptyResult = (patch: Partial<SyncResult>): SyncResult => ({
    state,
    imported: [],
    uploadedJson: [],
    uploadedPdf: [],
    needsReconnect: false,
    offline: false,
    error: null,
    ...patch,
  });

  if (!options.online) return emptyResult({ offline: true });

  const imported: Project[] = [];
  const uploadedJson: string[] = [];
  const uploadedPdf: string[] = [];

  try {
    const folderId = await options.client.ensureFolder(state.folderId);
    state.folderId = folderId;
    const remote = indexRemote(await options.client.listFiles(folderId));
    absorbLinks(state, remote);
    const plan = planMerge({
      local: [...localById.values()],
      remote,
      tombstones: state.tombstones,
    });

    for (const item of plan.download) {
      let data: unknown;
      try {
        data = await options.client.download(item.jsonFileId);
      } catch (error) {
        if (error instanceof DriveRequestError && error.status === 404) {
          if (localById.has(item.projectId)) {
            state.queue = enqueueJob(state.queue, { projectId: item.projectId, kind: "json" });
          }
          continue;
        }
        throw error;
      }
      const parsed = parseStoredProject(data);
      if (!parsed || parsed.id !== item.projectId) continue;
      const existing = localById.get(parsed.id);
      if (existing && existing.updatedAt >= parsed.updatedAt) {
        state.queue = enqueueJob(state.queue, { projectId: parsed.id, kind: "json" });
        continue;
      }
      const deletedAt = state.tombstones[parsed.id];
      if (deletedAt != null && parsed.updatedAt <= deletedAt) continue;
      localById.set(parsed.id, parsed);
      imported.push(parsed);
      delete state.tombstones[parsed.id];
      state.links[parsed.id] = {
        ...state.links[parsed.id],
        jsonFileId: item.jsonFileId,
        pdfFileId: item.pdfFileId ?? state.links[parsed.id]?.pdfFileId,
        remoteUpdatedAt: parsed.updatedAt,
      };
      state.queue = state.queue.filter((job) => job.projectId !== parsed.id);
    }

    const uploadIds = new Set(plan.upload.map((item) => item.projectId));
    for (const job of state.queue) {
      if (job.kind === "json" && localById.has(job.projectId)) uploadIds.add(job.projectId);
    }
    for (const id of uploadIds) state.queue = enqueueJob(state.queue, { projectId: id, kind: "json" });

    for (const id of uploadIds) {
      const project = localById.get(id);
      if (!project) continue;
      const uploaded = await options.client.upload({
        folderId,
        fileId: state.links[id]?.jsonFileId,
        name: driveFileName(project.name, project.id, "json"),
        mimeType: "application/json",
        body: new Blob([JSON.stringify(project)], { type: "application/json" }),
        appProperties: {
          [PROP_PROJECT]: project.id,
          [PROP_KIND]: "json",
          [PROP_UPDATED]: String(project.updatedAt),
        },
      });
      state.links[id] = {
        ...state.links[id],
        jsonFileId: uploaded.id,
        remoteUpdatedAt: project.updatedAt,
      };
      state.queue = state.queue.filter((job) => !(job.projectId === id && job.kind === "json"));
      uploadedJson.push(id);
      state.lastBackupAt = now;
    }

    const pdfIds = new Set<string>();
    for (const job of state.queue) {
      if (job.kind === "pdf" && localById.has(job.projectId)) pdfIds.add(job.projectId);
    }
    if (options.includeAllPdfs) {
      for (const project of localById.values()) pdfIds.add(project.id);
    }
    for (const id of pdfIds) {
      const project = localById.get(id);
      if (!project) continue;
      const bytes = await pdfBytesFor(id, project, options);
      if (!bytes) continue;
      state.queue = enqueueJob(state.queue, { projectId: id, kind: "pdf" });
      const uploaded = await options.client.upload({
        folderId,
        fileId: state.links[id]?.pdfFileId,
        name: driveFileName(project.name, project.id, "pdf"),
        mimeType: "application/pdf",
        body: new Blob([pdfBuffer(bytes)], { type: "application/pdf" }),
        appProperties: {
          [PROP_PROJECT]: project.id,
          [PROP_KIND]: "pdf",
          [PROP_UPDATED]: String(project.updatedAt),
        },
      });
      state.links[id] = { ...state.links[id], pdfFileId: uploaded.id };
      state.queue = state.queue.filter((job) => !(job.projectId === id && job.kind === "pdf"));
      uploadedPdf.push(id);
      state.lastBackupAt = now;
    }

    return { state, imported, uploadedJson, uploadedPdf, needsReconnect: false, offline: false, error: null };
  } catch (error) {
    if (error instanceof DriveAuthError) return emptyResult({ needsReconnect: true, imported, uploadedJson, uploadedPdf });
    if (error instanceof DriveOfflineError) return emptyResult({ offline: true, imported, uploadedJson, uploadedPdf });
    if (error instanceof DriveRequestError) return emptyResult({ error: error.message, imported, uploadedJson, uploadedPdf });
    const message = error instanceof Error ? error.message : "Drive backup failed.";
    return emptyResult({ error: message, imported, uploadedJson, uploadedPdf });
  }
}

function pdfBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

async function pdfBytesFor(
  id: string,
  project: Project,
  options: { pdfBodies?: ReadonlyMap<string, Uint8Array>; readPdf?: (project: Project) => Promise<Uint8Array | null> },
): Promise<Uint8Array | null> {
  const provided = options.pdfBodies?.get(id);
  if (provided && provided.byteLength > 0) return provided;
  if (!options.readPdf) return null;
  try {
    return await options.readPdf(project);
  } catch {
    return null;
  }
}

function absorbLinks(state: DrivePersisted, remote: RemoteSketch[]): void {
  for (const item of remote) {
    const prev = state.links[item.projectId] ?? {};
    state.links[item.projectId] = {
      jsonFileId: item.jsonFileId ?? prev.jsonFileId,
      pdfFileId: item.pdfFileId ?? prev.pdfFileId,
      remoteUpdatedAt: item.jsonFileId ? item.updatedAt : prev.remoteUpdatedAt,
    };
  }
}

function cloneState(state: DrivePersisted): DrivePersisted {
  const links: Record<string, DriveLink> = {};
  for (const [id, link] of Object.entries(state.links)) links[id] = { ...link };
  return {
    connected: state.connected,
    folderId: state.folderId,
    lastBackupAt: state.lastBackupAt,
    links,
    queue: state.queue.map((job) => ({ ...job })),
    tombstones: { ...state.tombstones },
  };
}

function parseLinks(raw: unknown): Record<string, DriveLink> {
  if (!raw || typeof raw !== "object") return {};
  const links: Record<string, DriveLink> = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const link = value as DriveLink;
    const next: DriveLink = {};
    if (typeof link.jsonFileId === "string") next.jsonFileId = link.jsonFileId;
    if (typeof link.pdfFileId === "string") next.pdfFileId = link.pdfFileId;
    if (typeof link.remoteUpdatedAt === "number" && Number.isFinite(link.remoteUpdatedAt)) next.remoteUpdatedAt = link.remoteUpdatedAt;
    links[id] = next;
  }
  return links;
}

function parseQueue(raw: unknown): DriveJob[] {
  if (!Array.isArray(raw)) return [];
  const queue: DriveJob[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const job = item as DriveJob;
    if (typeof job.projectId !== "string" || (job.kind !== "json" && job.kind !== "pdf")) continue;
    queue.push({ projectId: job.projectId, kind: job.kind });
  }
  return queue;
}

function parseTombstones(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== "object") return {};
  const tombstones: Record<string, number> = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === "number" && Number.isFinite(value)) tombstones[id] = value;
  }
  return tombstones;
}

function parseView(raw: unknown): View | null {
  if (!raw || typeof raw !== "object") return null;
  const view = raw as View;
  if (!Number.isFinite(view.originX) || !Number.isFinite(view.originY) || !(view.pxPerMm > 0)) return null;
  return { originX: view.originX, originY: view.originY, pxPerMm: view.pxPerMm };
}
