import { useEffect, useState } from "react";
import { desktopUpdater, type ApplyResult, type DownloadProgress, type GithubUpdateInfo } from "../lib/updater";

type Phase = "idle" | "checking" | "found" | "downloading" | "done" | "error";

export default function UpdatePanel() {
  const updater = desktopUpdater();
  const [version, setVersion] = useState("1.0.0");
  const [phase, setPhase] = useState<Phase>("idle");
  const [info, setInfo] = useState<GithubUpdateInfo | null>(null);
  const [result, setResult] = useState<ApplyResult | null>(null);
  const [progress, setProgress] = useState<DownloadProgress>({ percent: 0 });
  const [error, setError] = useState("");

  useEffect(() => {
    if (!updater) return;
    void updater.getVersion().then(setVersion).catch(() => {});
    void checkUpdate();
  }, []);

  async function checkUpdate(silent = true) {
    if (!updater) return;
    setError("");
    setPhase("checking");
    try {
      const response = await updater.check();
      if (!response.ok || !response.data) {
        if (!silent) setError(response.error ?? "检查更新失败");
        setPhase(silent ? "idle" : "error");
        return;
      }
      const data = response.data;
      if ((data as { noRelease?: boolean }).noRelease) {
        if (!silent) setError("仓库还没有发布版本，等发布第一个 Release 后就能检查更新了。");
        setPhase(silent ? "idle" : "error");
        return;
      }
      if (!data.canUpdate) {
        setPhase("idle");
        return;
      }
      setInfo(data);
      setResult(null);
      setPhase("found");
    } catch (e) {
      if (!silent) setError(String(e instanceof Error ? e.message : e));
      setPhase(silent ? "idle" : "error");
    }
  }

  async function installUpdate() {
    if (!updater || !info?.downloadUrl) return;
    setError("");
    setPhase("downloading");
    setProgress({ percent: 0 });
    try {
      const response = await updater.downloadAndInstall(info.downloadUrl, setProgress);
      if (!response.ok || !response.data) {
        setError(response.error ?? "更新失败");
        setPhase("error");
        return;
      }
      setResult(response.data);
      setPhase("done");
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
      setPhase("error");
    }
  }

  if (!updater) {
    const isAndroid = /Android/i.test(navigator.userAgent);
    return (
      <section className="panel">
        <h2 className="panel-title">版本与更新</h2>
        {isAndroid ? (
          <p className="panel-sub" style={{ marginBottom: 0 }}>
            当前安卓版。更新时拿到新版 APK，用文件管理器打开安装即可覆盖升级，
            包名和签名不变，你的学习数据会完整保留。不需要卸载旧版。
          </p>
        ) : (
          <p className="panel-sub" style={{ marginBottom: 0 }}>
            当前 Web 版。浏览器里的页面无法替换自身文件，需要更新时请用最新版重新打开本应用；
            你的学习数据存在浏览器本地，不会丢失。
          </p>
        )}
      </section>
    );
  }

  return (
    <section className="panel">
      <h2 className="panel-title">版本与更新</h2>
      <p className="panel-sub">
        当前版本 v{version}。启动时会自动检查 GitHub 上的新版本；下载更新包后自动安装，
        学习数据会带到新版本。
      </p>

      <div className="input-row">
        <button className="btn" onClick={() => void checkUpdate(false)} disabled={phase === "checking" || phase === "downloading"}>
          检查更新
        </button>
        {info && phase === "found" && (
          <button className="btn primary" onClick={() => void installUpdate()} disabled={!info.hasAsset}>
            {info.hasAsset ? `更新到 v${info.newVersion}` : "Release 缺少更新包"}
          </button>
        )}
        {result && (
          <button className="btn primary" onClick={() => void updater!.launch(result.newExe, result.oldDir ?? "", result)}>
            完成更新并重启
          </button>
        )}
      </div>

      {phase === "checking" && <p className="feedback">正在检查新版本…</p>}
      {phase === "downloading" && (
        <div className="update-progress">
          <div className="progress-track"><div className="progress-fill" style={{ width: `${progress.percent}%` }} /></div>
          <span>
            {progress.stage === 'extracting'
              ? `正在安装更新${progress.fileName ? ` · ${progress.fileName}` : ""}…`
              : progress.bytes !== undefined && progress.percent === 0
                ? `正在下载更新包 ${(progress.bytes / 1048576).toFixed(1)} MB`
                : `正在下载更新包 ${Math.min(100, Math.max(0, progress.percent))}%`}
          </span>
        </div>
      )}

      {info && phase === "found" && (
        <div className="preview-card">
          <div className="word-line"><strong>v{info.newVersion}</strong></div>
          <div className="translation">{info.notes || "无更新说明"}</div>
        </div>
      )}

      {phase === "done" && result && (
        <div className="feedback">
          {result.mode === "asar"
            ? `v${result.version} 已下载完成，点上方按钮后会自动替换应用文件并重启。学习数据不受影响。`
            : `已安装到「拾词-v${result.version}」，数据已复制过去。点上方按钮打开新版本后，旧版本会自动删除。`}
        </div>
      )}
      {error && <p className="update-error">{error}</p>}
    </section>
  );
}
