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
  mode: 'asar' | 'full';
  version: string;
  newExe: string;
  // 全量模式字段
  finalDir?: string;
  oldDir?: string;
  // 增量模式字段
  pendingAsar?: string;
  targetAsar?: string;
}

export interface DownloadProgress {
  percent: number;
  bytes?: number;
  stage?: 'downloading' | 'extracting';
  fileName?: string;
}

interface UpdaterBridge {
  getVersion: () => Promise<string>;
  check: () => Promise<{ ok: boolean; data?: GithubUpdateInfo; error?: string }>;
  downloadAndInstall: (
    url: string,
    onProgress?: (progress: DownloadProgress) => void,
  ) => Promise<{ ok: boolean; data?: ApplyResult; error?: string }>;
  launch: (exe: string, oldDir: string, result?: ApplyResult) => Promise<void>;
}

declare global {
  interface Window {
    shiciUpdater?: UpdaterBridge;
  }
}

export function desktopUpdater(): UpdaterBridge | null {
  return window.shiciUpdater ?? null;
}
