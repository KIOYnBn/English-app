import { useEffect, useRef, useState } from "react";
import { addItem, deleteItem, listItems, type ItemType, type StudyGoal, type StudyItem } from "../lib/db";
import { GOAL_LABELS, GOAL_ORDER, goalSummary } from "../lib/goals";
import {
  dictionarySize,
  isDictionaryReady,
  lookup,
  searchDictionary,
  speak,
  type DictionaryEntry,
} from "../lib/dictionary";
import { detectType, itemFromEntry, itemFromText } from "../lib/items";
import { createCard } from "../lib/scheduler";
import { useDebounced } from "../lib/useDebounced";

const TYPES: { value: ItemType; label: string }[] = [
  { value: "word", label: "单词" },
  { value: "phrase", label: "词组" },
  { value: "sentence", label: "句子" },
];

export default function CapturePage() {
  const [input, setInput] = useState("");
  const [entry, setEntry] = useState<DictionaryEntry | null>(null);
  const [note, setNote] = useState("");
  const [type, setType] = useState<ItemType>("word");
  const [goals, setGoals] = useState<StudyGoal[]>(["meaning"]);
  const [recent, setRecent] = useState<StudyItem[]>([]);
  const [message, setMessage] = useState("");
  const messageTimer = useRef<number | null>(null);

  useEffect(() => () => { if (messageTimer.current !== null) window.clearTimeout(messageTimer.current); }, []);

  const refreshRecent = () => listItems().then((items) => setRecent(items.slice(0, 8)));

  useEffect(() => {
    refreshRecent();
  }, []);

  const debouncedInput = useDebounced(input, 120);

  useEffect(() => {
    const value = debouncedInput.trim();
    const exact = lookup(value);
    setEntry(exact);
    if (!exact) setType(detectType(value || "word"));
    else setType("word");
  }, [debouncedInput]);

  const suggestions = debouncedInput.trim() && !entry ? searchDictionary(debouncedInput, 5) : [];

  async function save(source: "manual" | "dictionary" | "clipboard" = "manual") {
    const text = input.trim();
    if (!text) return;
    const item = entry ? itemFromEntry(entry, source, goals) : itemFromText(text, source, goals);
    item.note = note;
    item.type = type;
    await addItem(item, createCard());
    setInput("");
    setEntry(null);
    setNote("");
    setMessage(`已收下「${item.text}」`);
    await refreshRecent();
    if (messageTimer.current !== null) window.clearTimeout(messageTimer.current);
    messageTimer.current = window.setTimeout(() => setMessage(""), 2400);
  }

  async function pasteFromClipboard() {
    try {
      const text = await navigator.clipboard.readText();
      if (text) setInput(text.trim());
    } catch {
      setMessage("浏览器未授权剪贴板读取，请直接粘贴");
    }
  }

  return (
    <>
      <section className="panel">
        <h2 className="panel-title">随手记下</h2>
        <p className="panel-sub">输入英文即可，词库和例句会自动补上。不用选分类、不用填表。</p>

        <label className="field-label">单词 / 词组 / 句子</label>
        <input
          className="big-input"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              if (suggestions.length > 0) {
                setInput(suggestions[0].word);
              } else {
                void save();
              }
            }
          }}
          placeholder="abandon / give up / It takes time."
          autoComplete="off"
        />

        <div className="input-row">
          <button className="btn" onClick={() => void pasteFromClipboard()}>从剪贴板粘贴</button>
          <button className="btn" onClick={() => speak(input || "hello")}>听发音</button>
          <span style={{ fontSize: 12, color: "#9a978e" }}>回车直接保存</span>
        </div>

        {suggestions.length > 0 && (
          <div className="suggestions">
            {suggestions.map((item) => (
              <button key={item.word} className="suggestion" onClick={() => setInput(item.word)}>
                <strong>{item.word}</strong>
                <span>{item.translation.slice(0, 46)}</span>
              </button>
            ))}
          </div>
        )}

        {entry && (
          <div className="preview-card">
            <div className="word-line">
              <strong>{entry.word}</strong>
              <span className="phonetic">{entry.phonetic || entry.rich?.us}</span>
              <button className="icon-btn" onClick={() => speak(entry.word)}>朗读</button>
              {entry.rich?.uk && <span className="phonetic">英 {entry.rich.uk}</span>}
              {entry.rich?.us && <span className="phonetic">美 {entry.rich.us}</span>}
            </div>
            <div className="translation">{entry.translation || entry.rich?.en}</div>
            {(entry.example || entry.rich?.ex_en) && (
              <div className="example">
                <em>{entry.example?.[0] || entry.rich?.ex_en}</em>
                <span>{entry.example?.[1] || entry.rich?.ex_cn}</span>
              </div>
            )}
            {entry.rich?.tip && <div className="example"><span>{entry.rich.tip}</span></div>}
          </div>
        )}

        <div className="goal-block">
          <div className="field-label">这条你是为了记住什么？（可多选，复习时会按目标出题）</div>
          <div className="type-chips">
            {GOAL_ORDER.map((goal) => (
              <button
                key={goal}
                className={`chip goal-chip ${goals.includes(goal) ? "active" : ""}`}
                onClick={() => setGoals((previous) => {
                  if (previous.includes(goal)) return previous.length > 1 ? previous.filter((g) => g !== goal) : previous;
                  return [...previous, goal];
                })}
              >
                {GOAL_LABELS[goal]}
              </button>
            ))}
          </div>
        </div>

        <div className="type-chips">
          {TYPES.map((option) => (
            <button
              key={option.value}
              className={`chip ${type === option.value ? "active" : ""}`}
              onClick={() => setType(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>

        <textarea
          className="note-input"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder="备注（可选）：在哪儿看到的、为什么记它……"
        />

        <div className="input-row">
          <button className="btn primary" disabled={!input.trim()} onClick={() => void save()}>
            加入生词本
          </button>
          {message && <span style={{ fontSize: 13, color: "#2f6f5e" }}>{message}</span>}
          {!isDictionaryReady() && <span style={{ fontSize: 12, color: "#9a978e" }}>词库加载中…</span>}
        </div>
      </section>

      <section className="panel">
        <div className="list-header">
          <h2 className="panel-title">最近收下</h2>
          <span style={{ fontSize: 12, color: "#9a978e" }}>离线词库 {dictionarySize().toLocaleString()} 词</span>
        </div>
        {recent.length === 0 ? (
          <div className="empty"><strong>还没有记录</strong>在上面输入第一个词吧。</div>
        ) : (
          recent.map((item) => (
            <div className="item-row" key={item.id}>
              <div className="item-main">
                <strong>{item.text}</strong> <span className="goal-tag">{goalSummary(item)}</span>
                <p>{item.translation || item.note || "暂无释义"}</p>
              </div>
              <div className="item-actions">
                <button className="link-btn" onClick={() => speak(item.text)}>读</button>
                <button className="link-btn danger" onClick={() => void deleteItem(item.id!).then(refreshRecent)}>删</button>
              </div>
            </div>
          ))
        )}
      </section>
    </>
  );
}
