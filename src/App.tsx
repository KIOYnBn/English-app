import { useEffect, useRef, useState } from "react";
import CapturePage from "./components/CapturePage";
import ReviewPage from "./components/ReviewPage";
import DiscoverPage from "./components/DiscoverPage";
import UpdatePanel from "./components/UpdatePanel";
import { dictionarySize, loadDictionary } from "./lib/dictionary";
import { exportData, importData, type ReviewLog, type StudyItem, type StudyState } from "./lib/db";
import { getStats } from "./lib/scheduler";

type Tab = "capture" | "review" | "discover" | "settings";

export default function App() {
  const [tab, setTab] = useState<Tab>("capture");
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [due, setDue] = useState(0);
  const [total, setTotal] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  const refreshCounts = () => getStats().then((stats) => { setDue(stats.due); setTotal(stats.total); });

  useEffect(() => {
    let active = true;
    loadDictionary()
      .then(() => {
        // 先解锁界面，统计在后台算，避免首屏被 IndexedDB 查询拖慢。
        if (active) setReady(true);
        void refreshCounts();
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : "加载失败");
      });
    return () => { active = false; };
  }, []);

  async function handleExport() {
    const data = await exportData();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `拾词备份-${new Date().toISOString().slice(0, 10)}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function handleImport(file: File) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      throw new Error("备份文件不是有效的 JSON");
    }
    // JSON.parse 可能返回 null/数字/字符串，不能直接当对象读属性。
    if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as { items?: unknown }).items)) {
      throw new Error("备份格式不对：缺少 items 数组");
    }
    const payload = parsed as {
      items: StudyItem[];
      states?: StudyState[];
      logs?: ReviewLog[];
    };
    await importData(payload);
    await refreshCounts();
    window.location.reload();
  }

  if (error) return <div className="loading">词库加载失败：{error}</div>;
  if (!ready) return <div className="loading">正在加载离线词库…</div>;

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <h1>拾词</h1>
          <p>随手记下，到期再见。一个完全离线的英语积累本。</p>
        </div>
        <div className="header-meta">
          离线词库 {dictionarySize().toLocaleString()} 词<br />
          已收下 {total} 条 · 待复习 {due} 条
        </div>
      </header>

      <nav className="tabs">
        <button className={`tab ${tab === "capture" ? "active" : ""}`} onClick={() => { setTab("capture"); refreshCounts(); }}>
          记录
        </button>
        <button className={`tab ${tab === "review" ? "active" : ""}`} onClick={() => { setTab("review"); refreshCounts(); }}>
          复习 {due > 0 && <span className="tab-badge">{due}</span>}
        </button>
        <button className={`tab ${tab === "discover" ? "active" : ""}`} onClick={() => { setTab("discover"); refreshCounts(); }}>
          发散
        </button>
        <button className={`tab ${tab === "settings" ? "active" : ""}`} onClick={() => { setTab("settings"); refreshCounts(); }}>
          设置
        </button>
      </nav>

      {tab === "capture" && <CapturePage />}
      {tab === "review" && <ReviewPage />}
      {tab === "discover" && <DiscoverPage />}
      {tab === "settings" && <UpdatePanel />}

      <footer className="footer">
        <span>数据只存在这台设备 · 无账号 · 无同步 · 无广告</span>
        <span style={{ display: "flex", gap: 14 }}>
          <button className="link-btn" onClick={() => void handleExport()}>导出备份</button>
          <button className="link-btn" onClick={() => fileRef.current?.click()}>导入备份</button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            style={{ display: "none" }}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) {
                handleImport(file).catch((reason: unknown) => {
                  // 用局部提示，不设置全局 error（那会让整个界面变成错误页且无法恢复）。
                  window.alert(`导入失败：${reason instanceof Error ? reason.message : String(reason)}`);
                });
              }
            }}
          />
        </span>
      </footer>
    </div>
  );
}
