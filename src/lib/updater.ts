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
  // 主进程签发的一次性 token，真实路径只存在于主进程，渲染层无法伪造。
  token: string;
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
  launch: (result: ApplyResult) => Promise<void>;
}

declare global {
  interface Window {
    shiciUpdater?: UpdaterBridge;
  }
}

export function desktopUpdater(): UpdaterBridge | null {
  return window.shiciUpdater ?? null;
}
