/** Public OAuth client id from `.env`. Empty hides Google Drive backup. */
export const GOOGLE_CLIENT_ID = String(import.meta.env.VITE_GOOGLE_CLIENT_ID ?? "").trim();

/** Files this app creates. Not the rest of the user's Drive. */
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";

export const DRIVE_FOLDER_NAME = "Site Sketch";

export const FOLDER_APP_KEY = "siteSketchRole";
export const FOLDER_APP_VALUE = "root";

export const PROP_PROJECT = "siteSketchProjectId";
export const PROP_KIND = "siteSketchKind";
export const PROP_UPDATED = "siteSketchUpdatedAt";

export const DRIVE_IDLE_MS = 5000;

export function driveConfigured(clientId: string = GOOGLE_CLIENT_ID): boolean {
  return clientId.trim().length > 0;
}
