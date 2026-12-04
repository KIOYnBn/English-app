import { useEffect, useMemo, useRef, useState } from "react";
import {
  getDueQueue, getStats, gradeItem, Rating, ratingFromTyping, formatInterval,
  type QueueEntry, type StudyStats,
} from "../lib/scheduler";
import { speak } from "../lib/dictionary";
import { editDistance } from "../lib/items";
import {
  GOAL_LABELS, MODE_LABELS, activeGoal, buildCloze, goalSummary, recommendedMode,
  type ReviewMode,
} from "../lib/goals";

const MODE_OPTIONS: { value: ReviewMode | "auto"; label: string }[] = [
  { value: "auto", label: "按目标" },
  { value: "forward", label: MODE_LABELS.forward },
  { value: "reverse", label: MODE_LABELS.reverse },
  { value: "listening", label: MODE_LABELS.listening },
  { value: "cloze", label: MODE_LABELS.cloze },
  { value: "typing", label: MODE_LABELS.typing },
];

const INPUT_MODES: ReviewMode[] = ["typing", "listening", "cloze"];
const EMPTY_STATS: StudyStats = { total: 0, due: 0, newCount: 0, learning: 0, mastered: 0, reviewedToday: 0 };

export default function ReviewPage() {
  const [queue, setQueue] = useState<QueueEntry[]>([]);
  const [initialCount, setInitialCount] = useState(0);
  const [mode, setMode] = useState<ReviewMode | "auto">("auto");
  const [revealed, setRevealed] = useState(false);
  const [gradedCurrent, setGradedCurrent] = useState(false);
  const [typed, setTyped] = useState("");
  const [feedback, setFeedback] = useState("");
  const [stats, setStats] = useState<StudyStats>(EMPTY_STATS);
  const startedAt = useRef(0);
  const speakTimer = useRef<number | null>(null);
  const gradingRef = useRef(false);

  const load = async () => {
    const [nextQueue, nextStats] = await Promise.all([getDueQueue(), getStats()]);
    setQueue(nextQueue);
    setInitialCount(nextQueue.length);
    setStats(nextStats);
  };

  // 挂载时从 IndexedDB 加载队列（外部系统同步）。
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => { void load(); }, []);

  const current = queue[0];
  const effectiveMode: ReviewMode | null = current
    ? current.item.type === "grammar"
      ? "forward" // 语法条目强制正向回忆，其他模式对中文语法名没有意义
      : (mode === "auto" ? recommendedMode(current.item, current.state) : mode)
    : null;
  const cloze = current ? buildCloze(current.item) : null;

  // 换卡片时重置答题状态；这是对用户操作事件的响应，不是渲染期派生值。
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => {
    if (!current) return;
    // oxlint-disable-next-line react/set-state-in-effect
    setRevealed(false);
    setTyped("");
    setGradedCurrent(false);
    startedAt.current = Date.now();
    if (speakTimer.current !== null) window.clearTimeout(speakTimer.current);
    if (effectiveMode === "listening") {
      const text = current.item.text;
      speakTimer.current = window.setTimeout(() => speak(text), 220);
    }
    // 故意只依赖卡片 id 和模式：同 id 内容变化不应重置用户当前答题进度。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.item.id, effectiveMode]);

  useEffect(() => () => { if (speakTimer.current !== null) window.clearTimeout(speakTimer.current); }, []);

  const progress = useMemo(
    () => (initialCount ? ((initialCount - queue.length) / initialCount) * 100 : 0),
    [initialCount, queue.length],
  );

  async function applyGrade(rating: Rating) {
    if (!current || gradingRef.current) return;
    gradingRef.current = true;
    try {
      const card = await gradeItem(current.item.id!, rating);
      setFeedback(card ? `下次复习 · ${formatInterval(card)}` : "已记录");
      setRevealed(true);
      setGradedCurrent(true);
      await getStats().then(setStats);
    } finally {
      gradingRef.current = false;
    }
  }

  function nextCard() {
    setQueue((previous) => previous.filter((entry) => entry.item.id !== current?.item.id));
    setFeedback("");
  }

  function submitInput() {
    if (!current || !typed.trim()) return;
    const typos = editDistance(typed, current.item.text);
    const seconds = Math.max(1, (Date.now() - startedAt.current) / 1000);
    void applyGrade(ratingFromTyping(typos, seconds));
  }

  const prompt = (() => {
    if (!current || !effectiveMode) return "";
    if (effectiveMode === "reverse") return current.item.translation || current.item.note || current.item.text;
    if (effectiveMode === "cloze") return cloze ?? current.item.text;
    if (effectiveMode === "typing") return current.item.translation || "根据记忆打出内容";
    if (effectiveMode === "listening") return "听发音，写出你记住的内容";
    return current.item.text;
  })();

  return (
    <>
      <section className="panel">
        <div className="stats-grid">
          <div className="stat"><strong>{stats.due}</strong><span>待复习</span></div>
          <div className="stat"><strong>{stats.newCount}</strong><span>新记录</span></div>
          <div className="stat"><strong>{stats.learning}</strong><span>记忆中</span></div>
          <div className="stat"><strong>{stats.mastered}</strong><span>已掌握</span></div>
        </div>
        <div className="review-modes">
          {MODE_OPTIONS.map((option) => (
            <button
              key={option.value}
              className={`chip ${mode === option.value ? "active" : ""}`}
              onClick={() => setMode(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <div className="progress-track"><div className="progress-fill" style={{ width: `${progress}%` }} /></div>

        {!current || !effectiveMode ? (
          <div className="empty">
            <strong>现在没有到期的内容</strong>
            没有固定计划，也不用补进度。去「记录」里随手存点新东西，或直接去「发散」逛逛。
          </div>
        ) : (
          <div className="review-card">
            <div style={{ fontSize: 12, color: "#9a978e", marginBottom: 10 }}>
              已完成 {initialCount - queue.length} / {initialCount} 项
            </div>
            <div className="goal-line">
              <span>这条你记它是为了</span>
              <span className="goal-tag">{goalSummary(current.item)}</span>
              <span style={{ color: "#9a978e" }}>
                当前练：{GOAL_LABELS[activeGoal(current.item, current.state)]} · {MODE_LABELS[effectiveMode]}
              </span>
            </div>

            <div className={`review-prompt ${effectiveMode === "cloze" ? "cloze-prompt" : ""}`}>{prompt}</div>

            {effectiveMode === "listening" && (
              <div className="input-row" style={{ justifyContent: "center" }}>
                <button className="btn" onClick={() => speak(current.item.text)}>再听一遍</button>
              </div>
            )}

            {(effectiveMode === "forward" || effectiveMode === "reverse") && !revealed && (
              <div className="input-row" style={{ justifyContent: "center", marginTop: 26 }}>
                <button className="btn primary" onClick={() => setRevealed(true)}>显示答案</button>
              </div>
            )}

            {revealed && (
              <div className="reveal">
                <div className="translation">
                  {effectiveMode === "forward"
                    ? current.item.translation || "（这条是你自己记的，靠自己回忆）"
                    : current.item.text}
                </div>
                {(effectiveMode === "listening" || current.item.goals.includes("pronunciation")) && (
                  <div className="input-row" style={{ justifyContent: "center", marginTop: 10 }}>
                    <button className="btn" onClick={() => speak(current.item.text)}>听标准读音</button>
                  </div>
                )}
                {current.item.phonetic && <div className="phonetic">{current.item.phonetic}</div>}
                {current.item.exampleEn && (
                  <div className="example">
                    <em>{current.item.exampleEn}</em>
                    <span>{current.item.exampleCn}</span>
                  </div>
                )}
                {current.item.note && <div className="example"><span>{current.item.note}</span></div>}
                {current.item.tip && <div className="example"><span>{current.item.tip}</span></div>}
              </div>
            )}

            {INPUT_MODES.includes(effectiveMode) && !gradedCurrent && (
              <>
                <input
                  className="typing-input"
                  value={typed}
                  onChange={(event) => setTyped(event.target.value)}
                  onKeyDown={(event) => { if (event.key === "Enter") submitInput(); }}
                  placeholder={effectiveMode === "cloze" ? "填入空格处的词" : "在这里输入"}
                  autoComplete="off"
                  spellCheck={false}
                />
                <div className="input-row" style={{ justifyContent: "center" }}>
                  <button className="btn primary" disabled={!typed.trim()} onClick={submitInput}>提交</button>
                </div>
              </>
            )}

            {feedback && <div className="feedback">{feedback}</div>}

            {revealed && !gradedCurrent && (effectiveMode === "forward" || effectiveMode === "reverse") && (
              <div className="grade-row">
                <button className="grade again" onClick={() => void applyGrade(Rating.Again)}>重来<small>很快就再见</small></button>
                <button className="grade hard" onClick={() => void applyGrade(Rating.Hard)}>困难<small>缩短间隔</small></button>
                <button className="grade good" onClick={() => void applyGrade(Rating.Good)}>良好<small>正常推进</small></button>
                <button className="grade easy" onClick={() => void applyGrade(Rating.Easy)}>简单<small>拉长间隔</small></button>
              </div>
            )}

            {gradedCurrent && (
              <div className="input-row" style={{ justifyContent: "center" }}>
                <button className="btn primary" onClick={nextCard}>{queue.length > 1 ? "下一个" : "完成"}</button>
              </div>
            )}
          </div>
        )}
      </section>

      <section className="panel">
        <h2 className="panel-title">关于复习</h2>
        <p className="panel-sub" style={{ marginBottom: 0 }}>
          默认「按目标」出题：记含义走忆义/看义忆词，记读音走听音辨词，记用法走例句填空或拼写；
          多目标会随复习次数轮换。排程用 FSRS，只在你快忘的时候才推回来，没有每日指标。
        </p>
      </section>
    </>
  );
}
