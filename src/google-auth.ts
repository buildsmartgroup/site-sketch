import { DRIVE_SCOPE, GOOGLE_CLIENT_ID } from "./drive-config";
import { DriveAuthError, DriveCancelledError, DriveLoadError, DrivePopupError } from "./drive-sync";

type TokenResponse = {
  access_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
};

type TokenClient = {
  requestAccessToken: (overrideConfig?: { prompt?: "" | "consent" }) => void;
};

type Pending = {
  prompt: "" | "consent";
  resolve: (response: TokenResponse) => void;
  reject: (error: Error) => void;
};

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (response: TokenResponse) => void;
            error_callback?: (error: { type?: string; message?: string }) => void;
          }) => TokenClient;
          revoke?: (token: string, done?: () => void) => void;
        };
      };
    };
  }
}

export type GoogleAuth = {
  connect(): Promise<void>;
  silent(): Promise<void>;
  token(): Promise<string>;
  invalidate(): void;
  disconnect(): void;
};

export function createGoogleAuth(clientId: string = GOOGLE_CLIENT_ID): GoogleAuth {
  let accessToken: string | null = null;
  let expiresAt = 0;
  let client: TokenClient | null = null;
  let pending: Pending | null = null;
  let script: Promise<void> | null = null;

  function fresh(): boolean {
    return !!accessToken && Date.now() < expiresAt - 60_000;
  }

  async function request(prompt: "" | "consent"): Promise<void> {
    await loadScript(script, (next) => {
      script = next;
    });
    const oauth = window.google?.accounts?.oauth2;
    if (!oauth) throw new DriveLoadError();
    if (!client) {
      client = oauth.initTokenClient({
        client_id: clientId,
        scope: DRIVE_SCOPE,
        callback: (response) => {
          const current = pending;
          pending = null;
          if (!current) return;
          if (!response.access_token || response.error) current.reject(failure(response.error, current.prompt));
          else if (response.scope && !response.scope.includes("drive.file")) current.reject(new DriveAuthError("Google Drive permission was not granted."));
          else current.resolve(response);
        },
        error_callback: (error) => {
          const current = pending;
          pending = null;
          current?.reject(failure(error.type, current?.prompt ?? prompt));
        },
      });
    }
    const response = await new Promise<TokenResponse>((resolve, reject) => {
      if (pending) {
        reject(new DriveLoadError());
        return;
      }
      pending = { prompt, resolve, reject };
      try {
        client?.requestAccessToken({ prompt });
      } catch (error) {
        pending = null;
        reject(error instanceof Error ? error : new DriveLoadError());
      }
    });
    accessToken = response.access_token ?? null;
    expiresAt = Date.now() + (response.expires_in ?? 3600) * 1000;
    if (!accessToken) throw new DriveAuthError();
  }

  return {
    connect: () => request("consent"),
    silent: () => request(""),
    async token() {
      if (!fresh()) await request("");
      if (!accessToken) throw new DriveAuthError();
      return accessToken;
    },
    invalidate() {
      accessToken = null;
      expiresAt = 0;
    },
    disconnect() {
      const token = accessToken;
      accessToken = null;
      expiresAt = 0;
      if (!token) return;
      try {
        window.google?.accounts?.oauth2?.revoke?.(token, () => undefined);
      } catch {
        // Revoke is best-effort. The local session is already cleared.
      }
    },
  };
}

function failure(reason: string | undefined, prompt: "" | "consent"): Error {
  if (prompt === "") return new DriveAuthError();
  if (reason === "popup_closed" || reason === "access_denied") return new DriveCancelledError();
  if (reason === "popup_failed_to_open") return new DrivePopupError();
  return new DrivePopupError();
}

function loadScript(current: Promise<void> | null, adopt: (next: Promise<void> | null) => void): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (current) return current;
  const next = new Promise<void>((resolve, reject) => {
    const tag = document.createElement("script");
    tag.src = "https://accounts.google.com/gsi/client";
    tag.async = true;
    tag.onload = () => {
      if (window.google?.accounts?.oauth2) resolve();
      else {
        adopt(null);
        reject(new DriveLoadError());
      }
    };
    tag.onerror = () => {
      adopt(null);
      reject(new DriveLoadError());
    };
    document.head.append(tag);
  });
  adopt(next);
  return next;
}
