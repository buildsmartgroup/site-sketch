import {
  DRIVE_FOLDER_NAME,
  FOLDER_APP_KEY,
  FOLDER_APP_VALUE,
} from "./drive-config";
import { DriveAuthError, DriveOfflineError, DriveRequestError, type DriveClient, type ListedFile } from "./drive-sync";

type TokenSource = {
  token(): Promise<string>;
  invalidate(): void;
};

type ListResponse = {
  files?: {
    id?: string;
    name?: string;
    mimeType?: string;
    trashed?: boolean;
    appProperties?: Record<string, string>;
  }[];
  nextPageToken?: string;
};

export function createDriveClient(auth: TokenSource): DriveClient {
  return {
    ensureFolder(existingId) {
      return ensureFolder(auth, existingId);
    },
    listFiles(folderId) {
      return listChildren(auth, folderId);
    },
    upload(args) {
      return uploadFile(auth, args);
    },
    download(fileId) {
      return downloadFile(auth, fileId);
    },
  };
}

async function ensureFolder(auth: TokenSource, existingId: string | null): Promise<string> {
  if (existingId) {
    const response = await request(auth, `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(existingId)}?fields=id,trashed,mimeType`);
    if (response.ok) {
      const data = (await response.json()) as { id?: string; trashed?: boolean; mimeType?: string };
      if (data.id && !data.trashed && data.mimeType === "application/vnd.google-apps.folder") return data.id;
    } else if (response.status !== 404) {
      await fail(response);
    }
  }

  const query = `mimeType = 'application/vnd.google-apps.folder' and trashed = false and appProperties has { key='${FOLDER_APP_KEY}' and value='${FOLDER_APP_VALUE}' }`;
  const found = await listQuery(auth, query, "files(id,name,mimeType,appProperties)", 10);
  const folder = found.find((file) => file.appProperties?.[FOLDER_APP_KEY] === FOLDER_APP_VALUE);
  if (folder) return folder.id;

  const created = await request(auth, "https://www.googleapis.com/drive/v3/files?fields=id", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: DRIVE_FOLDER_NAME,
      mimeType: "application/vnd.google-apps.folder",
      appProperties: { [FOLDER_APP_KEY]: FOLDER_APP_VALUE },
    }),
  });
  if (!created.ok) await fail(created);
  const data = (await created.json()) as { id?: string };
  if (!data.id) throw new DriveRequestError(created.status);
  return data.id;
}

async function listChildren(auth: TokenSource, folderId: string): Promise<ListedFile[]> {
  const query = `${quote(folderId)} in parents and trashed = false`;
  return listQuery(auth, query, "nextPageToken,files(id,name,mimeType,appProperties)", 100);
}

async function listQuery(auth: TokenSource, query: string, fields: string, pageSize: number): Promise<ListedFile[]> {
  const files: ListedFile[] = [];
  let pageToken = "";
  for (let page = 0; page < 20; page += 1) {
    const url = new URL("https://www.googleapis.com/drive/v3/files");
    url.searchParams.set("q", query);
    url.searchParams.set("fields", fields);
    url.searchParams.set("pageSize", String(pageSize));
    url.searchParams.set("spaces", "drive");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const response = await request(auth, url.toString());
    if (!response.ok) await fail(response);
    const data = (await response.json()) as ListResponse;
    for (const file of data.files ?? []) {
      if (!file.id) continue;
      files.push({ id: file.id, name: file.name, appProperties: file.appProperties });
    }
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }
  return files;
}

async function uploadFile(
  auth: TokenSource,
  args: {
    folderId: string;
    fileId?: string;
    name: string;
    mimeType: string;
    body: Blob;
    appProperties: Record<string, string>;
  },
): Promise<{ id: string }> {
  try {
    return await uploadOnce(auth, args);
  } catch (error) {
    if (args.fileId && error instanceof DriveRequestError && error.status === 404) {
      return uploadOnce(auth, { ...args, fileId: undefined });
    }
    throw error;
  }
}

async function uploadOnce(
  auth: TokenSource,
  args: {
    folderId: string;
    fileId?: string;
    name: string;
    mimeType: string;
    body: Blob;
    appProperties: Record<string, string>;
  },
): Promise<{ id: string }> {
  const metadata: Record<string, unknown> = {
    name: args.name,
    mimeType: args.mimeType,
    appProperties: args.appProperties,
  };
  if (!args.fileId) metadata.parents = [args.folderId];
  const boundary = `sitesketch${crypto.randomUUID().replace(/-/g, "")}`;
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
    `--${boundary}\r\nContent-Type: ${args.mimeType}\r\n\r\n`,
    args.body,
    `\r\n--${boundary}--`,
  ]);
  const url = args.fileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(args.fileId)}?uploadType=multipart&fields=id,name,appProperties`
    : "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,appProperties";
  const response = await request(auth, url, {
    method: args.fileId ? "PATCH" : "POST",
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body,
  });
  if (!response.ok) await fail(response);
  const data = (await response.json()) as { id?: string };
  if (!data.id) throw new DriveRequestError(response.status);
  return { id: data.id };
}

async function downloadFile(auth: TokenSource, fileId: string): Promise<unknown> {
  const response = await request(auth, `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`);
  if (!response.ok) await fail(response);
  return response.json();
}

async function request(auth: TokenSource, url: string, init: RequestInit = {}, allowRetry = true): Promise<Response> {
  let token: string;
  try {
    token = await auth.token();
  } catch (error) {
    if (error instanceof DriveAuthError) throw error;
    throw new DriveAuthError();
  }
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  let response: Response;
  try {
    response = await fetch(url, { ...init, headers, cache: "no-store", signal: AbortSignal.timeout(20000) });
  } catch {
    throw new DriveOfflineError();
  }
  if (response.status === 401 && allowRetry) {
    auth.invalidate();
    return request(auth, url, init, false);
  }
  return response;
}

async function fail(response: Response): Promise<never> {
  if (response.status === 401) throw new DriveAuthError();
  throw new DriveRequestError(response.status);
}

function quote(value: string): string {
  return `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}
