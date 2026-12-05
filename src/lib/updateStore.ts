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

// 必须是 let：useSyncExternalStore 靠 getSnapshot 返回值的引用变化判断是否需要重渲染。
// 原地 Object.assign 会让 React 认为快照没变，导致下载已在跑但界面毫无反应。
let state: State = {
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
  // 返回新对象引用，React 才能检测到快照变化并重渲染。
  state = { ...state, ...partial };
  notify();
}

// 检查流程专用：绝不覆盖正在下载的状态。
// （下载中一次静默检查失败，曾把 phase 从 downloading 改回 idle，进度 UI 直接消失。）
function patchFromCheck(partial: Partial<State>) {
  if (state.phase === "downloading") return;
  patch(partial);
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
        patchFromCheck(!silent
          ? { error: response.error ?? "检查更新失败", phase: "error" }
          : { phase: "idle" });
        return;
      }
      const data = response.data;
      if ((data as { noRelease?: boolean }).noRelease) {
        patchFromCheck(!silent
          ? { error: "仓库还没有发布版本，等发布第一个 Release 后就能检查更新了。", phase: "error" }
          : { phase: "idle" });
        return;
      }
      if (!data.canUpdate) {
        patchFromCheck({ phase: "idle" });
        return;
      }
      // downloading 中：只更新 info，绝不碰 phase/result。
      if (state.phase === "downloading") {
        patch({ info: data });
        return;
      }
      // done 时：只有发现新版本才回到 found 并清空 result，
      // 否则保留「完成更新并重启」按钮的状态。
      if (state.phase === "done") {
        if (data.newVersion !== state.info?.newVersion) {
          patch({ info: data, result: null, phase: "found", progress: { percent: 0 } });
        }
        return;
      }
      patch({ info: data, result: null, phase: "found" });
    } catch (e) {
      patchFromCheck(!silent
        ? { error: String(e instanceof Error ? e.message : e), phase: "error" }
        : { phase: "idle" });
    } finally {
      checkPromise = null;
    }
  })();
  return checkPromise;
}

export function installUpdate(): Promise<void> {
  // 已在下载：复用同一个 Promise，绝不重复下载。
  if (downloadPromise) return downloadPromise;
  // 已完成：不重复下载，等用户主动点「完成更新并重启」。
  if (state.phase === "done") return Promise.resolve();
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
