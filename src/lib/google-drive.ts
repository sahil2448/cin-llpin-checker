const GOOGLE_IDENTITY_SCRIPT =
  "https://accounts.google.com/gsi/client";
const GOOGLE_API_SCRIPT =
  "https://apis.google.com/js/api.js";
const DRIVE_READ_SCOPE = "https://www.googleapis.com/auth/drive.file";
const MAX_DRIVE_FILE_SIZE = 20 * 1024 * 1024;
const SUPPORTED_MIME_TYPES = [
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
  "text/csv",
  "text/tab-separated-values",
  "text/plain",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/pdf",
  "application/vnd.google-apps.spreadsheet",
  "application/vnd.google-apps.document",
  "application/vnd.google-apps.presentation",
].join(",");

interface GoogleTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface GoogleTokenClient {
  requestAccessToken(options?: { prompt?: string }): void;
}

interface PickerDocument {
  id?: string;
  name?: string;
  mimeType?: string;
}

interface PickerResponse {
  action: string;
  docs?: PickerDocument[];
}

interface GooglePickerView {
  setMimeTypes(mimeTypes: string): GooglePickerView;
  setIncludeFolders(includeFolders: boolean): GooglePickerView;
}

interface GooglePickerInstance {
  setVisible(visible: boolean): void;
}

interface GooglePickerBuilder {
  addView(view: GooglePickerView): GooglePickerBuilder;
  setOAuthToken(token: string): GooglePickerBuilder;
  setDeveloperKey(key: string): GooglePickerBuilder;
  setCallback(callback: (data: PickerResponse) => void): GooglePickerBuilder;
  build(): GooglePickerInstance;
}

interface GoogleIdentity {
  accounts: {
    oauth2: {
      initTokenClient(options: {
        client_id: string;
        scope: string;
        callback: (response: GoogleTokenResponse) => void;
      }): GoogleTokenClient;
    };
  };
  picker: {
    Action: { PICKED: string; CANCEL: string };
    ViewId: { DOCS: string };
    DocsView: new (viewId: string) => GooglePickerView;
    PickerBuilder: new () => GooglePickerBuilder;
  };
}

interface GoogleApiLoader {
  load(apiName: string, callback: () => void): void;
}

declare global {
  interface Window {
    google?: GoogleIdentity;
    gapi?: GoogleApiLoader;
  }
}

let scriptsPromise: Promise<void> | undefined;

function loadScript(source: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = source;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Could not load Google Drive tools."));
    document.head.append(script);
  });
}

export function loadGoogleDriveTools(): Promise<void> {
  if (!scriptsPromise) {
    scriptsPromise = Promise.all([
      loadScript(GOOGLE_IDENTITY_SCRIPT),
      loadScript(GOOGLE_API_SCRIPT),
    ])
      .then(
        () =>
          new Promise<void>((resolve, reject) => {
            if (!window.gapi) {
              reject(new Error("Google Drive picker did not initialize."));
              return;
            }
            window.gapi.load("picker", resolve);
          }),
      )
      .then(() => {
        if (!window.google?.accounts.oauth2 || !window.google.picker) {
          throw new Error("Google Drive tools are unavailable in this browser.");
        }
      })
      .catch((error: unknown) => {
        scriptsPromise = undefined;
        throw error;
      });
  }
  return scriptsPromise;
}

function exportedFileName(file: PickerDocument): { name: string; mimeType?: string } {
  switch (file.mimeType) {
    case "application/vnd.google-apps.spreadsheet":
      return { name: `${file.name ?? "Google Sheet"}.csv`, mimeType: "text/csv" };
    case "application/vnd.google-apps.document":
      return { name: `${file.name ?? "Google Doc"}.txt`, mimeType: "text/plain" };
    case "application/vnd.google-apps.presentation":
      return { name: `${file.name ?? "Google Slides"}.pdf`, mimeType: "application/pdf" };
    default:
      return { name: file.name ?? "Google Drive file" };
  }
}

async function downloadSelectedFile(
  file: PickerDocument,
  accessToken: string,
): Promise<File> {
  if (!file.id) throw new Error("Google Drive did not return a file ID.");
  const exported = exportedFileName(file);
  const endpoint =
    exported.mimeType && file.mimeType?.startsWith("application/vnd.google-apps.")
      ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}/export?mimeType=${encodeURIComponent(exported.mimeType)}`
      : `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`;
  const response = await fetch(endpoint, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) {
    throw new Error(`Could not download the selected Drive file (HTTP ${response.status}).`);
  }
  const contentLength = Number(response.headers.get("Content-Length"));
  if (contentLength > MAX_DRIVE_FILE_SIZE) {
    throw new Error("This Google Drive file is over the 20 MB limit.");
  }
  const blob = await response.blob();
  if (blob.size > MAX_DRIVE_FILE_SIZE) {
    throw new Error("This Google Drive file is over the 20 MB limit.");
  }
  return new File([blob], exported.name, {
    type: exported.mimeType ?? blob.type,
  });
}

export async function pickGoogleDriveFile(
  apiKey: string,
  clientId: string,
): Promise<File | null> {
  await loadGoogleDriveTools();
  const google = window.google;
  if (!google?.accounts.oauth2 || !google.picker) {
    throw new Error("Google Drive tools are unavailable in this browser.");
  }

  return new Promise<File | null>((resolve, reject) => {
    const tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_READ_SCOPE,
      callback: (tokenResponse) => {
        const accessToken = tokenResponse.access_token;
        if (tokenResponse.error || !accessToken) {
          reject(
            new Error(
              tokenResponse.error_description ??
                tokenResponse.error ??
                "Google Drive authorization was not completed.",
            ),
          );
          return;
        }

        const view = new google.picker.DocsView(google.picker.ViewId.DOCS)
          .setMimeTypes(SUPPORTED_MIME_TYPES)
          .setIncludeFolders(false);
        const picker = new google.picker.PickerBuilder()
          .addView(view)
          .setOAuthToken(accessToken)
          .setDeveloperKey(apiKey)
          .setCallback((pickerResponse) => {
            if (pickerResponse.action === google.picker.Action.CANCEL) {
              resolve(null);
              return;
            }
            if (pickerResponse.action !== google.picker.Action.PICKED) {
              reject(new Error("Google Drive picker could not complete file selection."));
              return;
            }
            const selected = pickerResponse.docs?.[0];
            if (!selected) {
              reject(new Error("Google Drive did not return the selected file."));
              return;
            }
            void downloadSelectedFile(selected, accessToken)
              .then(resolve)
              .catch(reject);
          })
          .build();
        picker.setVisible(true);
      },
    });
    tokenClient.requestAccessToken();
  });
}

