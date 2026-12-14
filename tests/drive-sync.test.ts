import { describe, expect, it } from "vitest";
import { PROP_KIND, PROP_PROJECT, PROP_UPDATED } from "../src/drive-config";
import {
  DriveAuthError,
  DriveRequestError,
  driveFileName,
  driveStatusText,
  emptyDriveState,
  enqueueJob,
  formatBackupClock,
  indexRemote,
  parseDriveState,
  parseStoredProject,
  planMerge,
  syncDrive,
  type DriveClient,
  type DrivePersisted,
  type ListedFile,
} from "../src/drive-sync";
import { emptyPlan, type Project } from "../src/types";

function sketch(id: string, updatedAt: number, name = "Main bath"): Project {
  return { id, name, createdAt: updatedAt - 10, updatedAt, plan: emptyPlan() };
}

function connected(partial: Partial<DrivePersisted> = {}): DrivePersisted {
  return { ...emptyDriveState(), connected: true, folderId: "folder-1", ...partial };
}

type Stored = {
  id: string;
  name: string;
  mimeType: string;
  appProperties: Record<string, string>;
  body: Uint8Array;
};

function memoryDrive(failUpload?: () => Error | null) {
  const files = new Map<string, Stored>();
  let seq = 1;
  const calls = { upload: 0, download: 0 };
  const client: DriveClient = {
    async ensureFolder(existing) {
      return existing ?? "folder-1";
    },
    async listFiles() {
      return [...files.values()].map((file) => ({
        id: file.id,
        name: file.name,
        appProperties: { ...file.appProperties },
      }));
    },
    async upload(args) {
      calls.upload += 1;
      const error = failUpload?.();
      if (error) throw error;
      const id = args.fileId && files.has(args.fileId) ? args.fileId : `file-${seq++}`;
      files.set(id, {
        id,
        name: args.name,
        mimeType: args.mimeType,
        appProperties: { ...args.appProperties },
        body: new Uint8Array(await args.body.arrayBuffer()),
      });
      return { id };
    },
    async download(fileId) {
      calls.download += 1;
      const file = files.get(fileId);
      if (!file) throw new DriveRequestError(404);
      return JSON.parse(new TextDecoder().decode(file.body));
    },
  };
  return { files, calls, client };
}

function seed(files: Map<string, Stored>, project: Project, id = "remote-json"): string {
  files.set(id, {
    id,
    name: driveFileName(project.name, project.id, "json"),
    mimeType: "application/json",
    appProperties: {
      [PROP_PROJECT]: project.id,
      [PROP_KIND]: "json",
      [PROP_UPDATED]: String(project.updatedAt),
    },
    body: new TextEncoder().encode(JSON.stringify(project)),
  });
  return id;
}

describe("drive filenames and status", () => {
  it("names one json file and one pdf per sketch", () => {
    const id = "123e4567-e89b-12d3-a456-426614174000";
    expect(driveFileName("Main bath", id, "json")).toBe("Main bath (123e4567).sitesketch.json");
    expect(driveFileName("Main bath", id, "pdf")).toBe("Main bath (123e4567).pdf");
    expect(driveFileName("a/b:c", id, "json")).toBe("a b c (123e4567).sitesketch.json");
    expect(driveFileName("   ", id, "json")).toBe("Sketch (123e4567).sitesketch.json");
  });

  it("formats the status bar clock and the offline queue", () => {
    const lastBackupAt = new Date(2026, 11, 14, 10, 3).getTime();
    expect(formatBackupClock(lastBackupAt)).toBe("10:03");
    expect(driveStatusText({
      connected: true,
      online: true,
      syncing: false,
      scheduled: false,
      needsReconnect: false,
      queued: 0,
      lastBackupAt,
    })).toBe("Drive ✓ 10:03");
    expect(driveStatusText({
      connected: true,
      online: false,
      syncing: false,
      scheduled: false,
      needsReconnect: false,
      queued: 2,
      lastBackupAt,
    })).toBe("Drive offline, will sync");
    expect(driveStatusText({
      connected: false,
      online: true,
      syncing: false,
      scheduled: false,
      needsReconnect: false,
      queued: 0,
      lastBackupAt: null,
    })).toBeNull();
    expect(driveStatusText({
      connected: true,
      online: true,
      syncing: false,
      scheduled: false,
      needsReconnect: true,
      queued: 1,
      lastBackupAt,
    })).toBe("Reconnect Drive");
  });
});

describe("merge", () => {
  const remote = (projectId: string, updatedAt: number, jsonFileId = "json-1"): ListedFile => ({
    id: jsonFileId,
    appProperties: {
      [PROP_PROJECT]: projectId,
      [PROP_KIND]: "json",
      [PROP_UPDATED]: String(updatedAt),
    },
  });

  it("imports a missing sketch and a newer remote copy", () => {
    const indexed = indexRemote([
      remote("cloud", 50, "c-json"),
      remote("both", 20, "old"),
      remote("both", 40, "new"),
      { id: "pdf-1", appProperties: { [PROP_PROJECT]: "both", [PROP_KIND]: "pdf" } },
    ]);
    const plan = planMerge({
      local: [{ id: "both", updatedAt: 10 }, { id: "local-only", updatedAt: 5 }],
      remote: indexed,
      tombstones: {},
    });
    expect(plan.download.map((item) => item.projectId).sort()).toEqual(["both", "cloud"]);
    expect(plan.download.find((item) => item.projectId === "both")).toMatchObject({ jsonFileId: "new", pdfFileId: "pdf-1", remoteUpdatedAt: 40 });
    expect(plan.upload.map((item) => item.projectId)).toEqual(["local-only"]);
  });

  it("keeps a local sketch that is newer and skips equal timestamps", () => {
    const plan = planMerge({
      local: [{ id: "newer", updatedAt: 30 }, { id: "same", updatedAt: 10 }],
      remote: indexRemote([remote("newer", 10, "n"), remote("same", 10, "s")]),
      tombstones: {},
    });
    expect(plan.download).toEqual([]);
    expect(plan.upload.map((item) => item.projectId)).toEqual(["newer"]);
  });

  it("does not import a sketch deleted on this device", () => {
    const plan = planMerge({
      local: [],
      remote: indexRemote([remote("gone", 10)]),
      tombstones: { gone: 10 },
    });
    expect(plan.download).toEqual([]);
    expect(plan.upload).toEqual([]);
  });

  it("imports when Drive was edited after the local delete", () => {
    const plan = planMerge({
      local: [],
      remote: indexRemote([remote("gone", 25)]),
      tombstones: { gone: 10 },
    });
    expect(plan.download.map((item) => item.projectId)).toEqual(["gone"]);
  });
});

describe("syncDrive", () => {
  it("queues while offline and uploads once the queue flushes", async () => {
    const mem = memoryDrive();
    const local = [sketch("p1", 1_000)];
    const offline = await syncDrive({
      client: mem.client,
      state: connected(),
      local,
      online: false,
      pendingJson: ["p1"],
    });
    expect(offline.offline).toBe(true);
    expect(offline.state.queue).toEqual([{ projectId: "p1", kind: "json" }]);
    expect(mem.files.size).toBe(0);

    const online = await syncDrive({
      client: mem.client,
      state: offline.state,
      local,
      online: true,
      now: 5_000,
    });
    expect(online.uploadedJson).toEqual(["p1"]);
    expect(online.state.queue).toEqual([]);
    expect(online.state.lastBackupAt).toBe(5_000);
    expect(mem.files.size).toBe(1);
    const file = [...mem.files.values()][0];
    expect(file.name).toBe("Main bath (p1).sitesketch.json");
    expect(JSON.parse(new TextDecoder().decode(file.body)).id).toBe("p1");
  });

  it("dedupes the queue", () => {
    const once = enqueueJob([], { projectId: "p", kind: "json" });
    const twice = enqueueJob(once, { projectId: "p", kind: "json" });
    const both = enqueueJob(twice, { projectId: "p", kind: "pdf" });
    expect(twice).toEqual([{ projectId: "p", kind: "json" }]);
    expect(both).toEqual([
      { projectId: "p", kind: "json" },
      { projectId: "p", kind: "pdf" },
    ]);
  });

  it("updates the same Drive file when the local sketch is newer", async () => {
    const mem = memoryDrive();
    const first = await syncDrive({
      client: mem.client,
      state: connected(),
      local: [sketch("p1", 1_000, "Bath")],
      online: true,
    });
    const fileId = first.state.links.p1?.jsonFileId;
    const second = await syncDrive({
      client: mem.client,
      state: first.state,
      local: [sketch("p1", 2_000, "Ensuite")],
      online: true,
    });
    expect(second.state.links.p1?.jsonFileId).toBe(fileId);
    expect(mem.files.size).toBe(1);
    const file = mem.files.get(fileId!);
    expect(file?.name).toBe("Ensuite (p1).sitesketch.json");
    expect(JSON.parse(new TextDecoder().decode(file!.body)).updatedAt).toBe(2_000);
    expect(mem.calls.upload).toBe(2);
  });

  it("imports a newer Drive copy and does not upload the older local one", async () => {
    const mem = memoryDrive();
    seed(mem.files, sketch("p1", 5_000, "Cloud"));
    const result = await syncDrive({
      client: mem.client,
      state: connected(),
      local: [sketch("p1", 1_000, "Old")],
      online: true,
    });
    expect(result.imported.map((project) => project.name)).toEqual(["Cloud"]);
    expect(result.uploadedJson).toEqual([]);
    expect(mem.calls.upload).toBe(0);
    expect(result.state.links.p1?.remoteUpdatedAt).toBe(5_000);
  });

  it("leaves the Drive file in place when the sketch was deleted locally", async () => {
    const mem = memoryDrive();
    const fileId = seed(mem.files, sketch("p1", 1_000));
    const result = await syncDrive({
      client: mem.client,
      state: connected({ tombstones: { p1: 1_500 } }),
      local: [],
      online: true,
    });
    expect(result.imported).toEqual([]);
    expect(result.uploadedJson).toEqual([]);
    expect(mem.files.has(fileId)).toBe(true);
    expect(mem.calls.upload).toBe(0);
  });

  it("restores a Drive sketch edited after the local delete", async () => {
    const mem = memoryDrive();
    seed(mem.files, sketch("p1", 3_000, "Back"));
    const result = await syncDrive({
      client: mem.client,
      state: connected({ tombstones: { p1: 1_500 } }),
      local: [],
      online: true,
    });
    expect(result.imported.map((project) => project.name)).toEqual(["Back"]);
    expect(result.state.tombstones.p1).toBeUndefined();
  });

  it("skips a transfer when updatedAt matches", async () => {
    const mem = memoryDrive();
    seed(mem.files, sketch("p1", 1_000));
    const result = await syncDrive({
      client: mem.client,
      state: connected(),
      local: [sketch("p1", 1_000)],
      online: true,
    });
    expect(result.imported).toEqual([]);
    expect(result.uploadedJson).toEqual([]);
    expect(mem.calls.upload).toBe(0);
  });

  it("keeps the queue when Drive asks for a fresh sign-in", async () => {
    let failed = false;
    const mem = memoryDrive(() => {
      if (failed) return null;
      failed = true;
      return new DriveAuthError();
    });
    const result = await syncDrive({
      client: mem.client,
      state: connected(),
      local: [sketch("p1", 1_000)],
      online: true,
      pendingJson: ["p1"],
    });
    expect(result.needsReconnect).toBe(true);
    expect(result.state.queue).toEqual([{ projectId: "p1", kind: "json" }]);
    expect(mem.files.size).toBe(0);
  });

  it("uploads a pdf in place beside the json", async () => {
    const mem = memoryDrive();
    const local = [sketch("p1", 1_000)];
    const pdf = new Uint8Array([1, 2, 3, 4]);
    const first = await syncDrive({
      client: mem.client,
      state: connected(),
      local,
      online: true,
      pendingPdf: ["p1"],
      pdfBodies: new Map([["p1", pdf]]),
    });
    expect(first.uploadedPdf).toEqual(["p1"]);
    const pdfId = first.state.links.p1?.pdfFileId;
    const stored = [...mem.files.values()].find((file) => file.id === pdfId);
    expect(stored?.name).toBe("Main bath (p1).pdf");
    expect(stored?.mimeType).toBe("application/pdf");
    expect([...stored!.body]).toEqual([1, 2, 3, 4]);

    const second = await syncDrive({
      client: mem.client,
      state: first.state,
      local,
      online: true,
      pendingPdf: ["p1"],
      pdfBodies: new Map([["p1", new Uint8Array([9])]]),
    });
    expect(second.state.links.p1?.pdfFileId).toBe(pdfId);
    expect(mem.files.get(pdfId!)?.body).toEqual(new Uint8Array([9]));
  });

  it("rejects a stored file that is not a sketch", () => {
    expect(parseStoredProject({ hello: "no" })).toBeNull();
    expect(parseStoredProject(sketch("p1", 10))?.plan.units).toBe("mm");
    expect(parseDriveState({ connected: "yes", queue: [{ projectId: 1 }] }).connected).toBe(false);
    expect(parseDriveState({ connected: true, queue: [{ projectId: "p", kind: "json" }], folderId: "f" }).queue).toEqual([
      { projectId: "p", kind: "json" },
    ]);
  });
});
