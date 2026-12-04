// 模块级更新状态：页面切换导致组件卸载/重挂载时，状态和下载进度不丢失。
// 所有 check/download 的 Promise 都存在模块作用域，重复调用直接复用。
import { desktopUpdater, type ApplyResult, type DownloadProgress, type GithubUpdateInfo } from "./updater";

export type Phase = "idle" | "checking" | "found" | "downloading" | "done" | "error";

interface State {
  version: string;
  phase: Phase;
  info: GithubUpdateInfo | null;
  result: ApplyResult | null;
  progress: DownloadProgress;
  error: string;
}

type Listener = () => void;

const state: State = {
  version: "1.0.0",
  phase: "idle",
  info: null,
  result: null,
  progress: { percent: 0 },
  error: "",
};

const listeners = new Set<Listener>();
let initialized = false;
let checkPromise: Promise<void> | null = null;
let downloadPromise: Promise<void> | null = null;

export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getState(): State {
  return state;
}

function notify() {
  for (const listener of listeners) listener();
}

function patch(partial: Partial<State>) {
  Object.assign(state, partial);
  notify();
}

export function checkUpdate(silent = true): Promise<void> {
  // 已有检查在进行中，复用它。
  if (checkPromise) return checkPromise;
  const updater = desktopUpdater();
  if (!updater) return Promise.resolve();

  // 下载中或已完成时，手动检查不应把界面切回 checking。
  if (state.phase !== "downloading" && state.phase !== "done") patch({ error: "", phase: "checking" });
  checkPromise = (async () => {
    try {
      const response = await updater.check();
      if (!response.ok || !response.data) {
        if (!silent) patch({ error: response.error ?? "检查更新失败", phase: "error" });
        else patch({ phase: "idle" });
        return;
      }
      const data = response.data;
      if ((data as { noRelease?: boolean }).noRelease) {
        if (!silent) patch({ error: "仓库还没有发布版本，等发布第一个 Release 后就能检查更新了。", phase: "error" });
        else patch({ phase: "idle" });
        return;
      }
      if (!data.canUpdate) {
        // 不覆盖正在下载/已完成的状态。
        if (state.phase !== "downloading" && state.phase !== "done") patch({ phase: "idle" });
        return;
      }
      // 下载中/已完成时只更新信息，不重置 result 和 phase。
      if (state.phase === "downloading" || state.phase === "done") {
        patch({ info: data });
      } else {
        patch({ info: data, result: null, phase: "found" });
      }
    } catch (e) {
      if (!silent) patch({ error: String(e instanceof Error ? e.message : e), phase: "error" });
      else patch({ phase: "idle" });
    } finally {
      checkPromise = null;
    }
  })();
  return checkPromise;
}

export function installUpdate(): Promise<void> {
  // 已在下载：复用同一个 Promise，绝不重复下载。
  if (downloadPromise) return downloadPromise;
  const updater = desktopUpdater();
  const url = state.info?.downloadUrl;
  if (!updater || !url) return Promise.resolve();

  patch({ error: "", phase: "downloading", progress: { percent: 0 } });
  downloadPromise = (async () => {
    try {
      const response = await updater.downloadAndInstall(url, (progress) => patch({ progress }));
      if (!response.ok || !response.data) {
        patch({ error: response.error ?? "更新失败", phase: "error" });
        return;
      }
      patch({ result: response.data, phase: "done" });
    } catch (e) {
      patch({ error: String(e instanceof Error ? e.message : e), phase: "error" });
    } finally {
      downloadPromise = null;
    }
  })();
  return downloadPromise;
}

export function initialize(): void {
  if (initialized) return;
  initialized = true;
  const updater = desktopUpdater();
  if (!updater) return;
  void updater.getVersion().then((version) => patch({ version })).catch(() => {});
  void checkUpdate();
}

export function isDownloading(): boolean {
  return downloadPromise !== null;
}
