export interface GithubUpdateInfo {
  noRelease?: boolean;
  currentVersion: string;
  newVersion: string;
  notes: string;
  publishedAt: string;
  canUpdate: boolean;
  hasAsset: boolean;
  assetName: string;
  downloadUrl: string;
}

export interface ApplyResult {
  finalDir: string;
  newExe: string;
  version: string;
  oldDir: string;
}

interface UpdaterBridge {
  getVersion: () => Promise<string>;
  check: () => Promise<{ ok: boolean; data?: GithubUpdateInfo; error?: string }>;
  downloadAndInstall: (
    url: string,
    onProgress?: (percent: number) => void,
  ) => Promise<{ ok: boolean; data?: ApplyResult; error?: string }>;
  launch: (exe: string, oldDir: string) => Promise<void>;
}

declare global {
  interface Window {
    shiciUpdater?: UpdaterBridge;
  }
}

export function desktopUpdater(): UpdaterBridge | null {
  return window.shiciUpdater ?? null;
}
