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
import { detectType, itemFromEntry, itemFromGrammar, itemFromText } from "../lib/items";
import { createCard } from "../lib/scheduler";
import { useDebounced } from "../lib/useDebounced";

const TYPES: { value: ItemType; label: string }[] = [
  { value: "word", label: "单词" },
  { value: "phrase", label: "词组" },
  { value: "sentence", label: "句子" },
  { value: "grammar", label: "语法" },
];

export default function CapturePage() {
  const [input, setInput] = useState("");
  const [entry, setEntry] = useState<DictionaryEntry | null>(null);
  const [note, setNote] = useState("");
  const [type, setType] = useState<ItemType>("word");
  const [grammarExplanation, setGrammarExplanation] = useState("");
  const [grammarExampleEn, setGrammarExampleEn] = useState("");
  const [grammarExampleCn, setGrammarExampleCn] = useState("");
  const [grammarTip, setGrammarTip] = useState("");
  const [customOpen, setCustomOpen] = useState(false);
  const [customMeaning, setCustomMeaning] = useState("");
  const [customPhonetic, setCustomPhonetic] = useState("");
  const [customExampleEn, setCustomExampleEn] = useState("");
  const [customExampleCn, setCustomExampleCn] = useState("");
  const [goals, setGoals] = useState<StudyGoal[]>(["meaning"]);
  const [recent, setRecent] = useState<StudyItem[]>([]);
  const [message, setMessage] = useState("");
  const messageTimer = useRef<number | null>(null);
  const prefilledFor = useRef<string>("");
  const typeTouched = useRef(false);

  useEffect(() => () => { if (messageTimer.current !== null) window.clearTimeout(messageTimer.current); }, []);

  const refreshRecent = () => listItems().then((items) => setRecent(items.slice(0, 8)));

  useEffect(() => {
    refreshRecent();
  }, []);

  const debouncedInput = useDebounced(input, 120);

  // 输入变化属于外部事件，需同步重置预填字段；故意不依赖 type，
  // 否则用户手选的类型会被自动探测覆盖。
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => {
    if (type === "grammar") return;
    const value = debouncedInput.trim();
    const exact = lookup(value);
    // oxlint-disable-next-line react/set-state-in-effect
    setEntry(exact);

    // 用户没手动选过类型时，才按词典/文本自动判断。
    if (!typeTouched.current) setType(exact ? "word" : detectType(value || "word"));

    // 词条变化时重置预填字段；用户手改过的内容不覆盖。
    const key = exact ? `dict:${exact.word}` : `text:${value}`;
    if (key !== prefilledFor.current) {
      prefilledFor.current = key;
      setCustomMeaning(exact ? exact.translation || exact.rich?.en || "" : "");
      setCustomPhonetic(exact ? exact.phonetic || exact.rich?.us || "" : "");
      setCustomExampleEn(exact ? exact.example?.[0] || exact.rich?.ex_en || "" : "");
      setCustomExampleCn(exact ? exact.example?.[1] || exact.rich?.ex_cn || "" : "");
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedInput]);

  const suggestions = type !== "grammar" && debouncedInput.trim() && !entry
    ? searchDictionary(debouncedInput, 5)
    : [];

  async function save(source: "manual" | "dictionary" | "clipboard" = "manual") {
    const text = input.trim();
    if (!text) return;
    // 回车保存时 input 是最新的，而 entry 来自 120ms 防抖，可能还是上一个词。
    // 这里同步查一次词典，避免快速输入时存错释义。
    const resolved = type === "grammar" ? null : lookup(text) ?? entry;
    const item = type === "grammar"
      ? itemFromGrammar(text, grammarExplanation, grammarExampleEn, grammarExampleCn, grammarTip)
      : resolved
        ? itemFromEntry(resolved, source, goals)
        : itemFromText(text, source, goals);
    // 手动填写的内容优先，覆盖词典预填或空值。
    // 但若输入已变化（防抖未跟上），预填字段属于旧词，不能覆盖新词释义。
    const prefillStale = resolved?.word?.toLowerCase() !== entry?.word?.toLowerCase();
    if (type !== "grammar" && !prefillStale) {
      if (customMeaning.trim()) item.translation = customMeaning.trim();
      if (customPhonetic.trim()) item.phonetic = customPhonetic.trim();
      if (customExampleEn.trim()) item.exampleEn = customExampleEn.trim();
      if (customExampleCn.trim()) item.exampleCn = customExampleCn.trim();
      item.type = type;
    }
    item.note = note;
    await addItem(item, createCard());
    setInput("");
    setEntry(null);
    setNote("");
    setGrammarExplanation("");
    setGrammarExampleEn("");
    setGrammarExampleCn("");
    setGrammarTip("");
    setCustomMeaning("");
    setCustomPhonetic("");
    setCustomExampleEn("");
    setCustomExampleCn("");
    prefilledFor.current = "";
    typeTouched.current = false;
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
        <p className="panel-sub">输入英文即可，词库和例句会自动补上；词典里没有的词，可以点「自己填含义」手动记录。</p>

        <div className="type-chips">
          {TYPES.map((option) => (
            <button
              key={option.value}
              className={`chip ${type === option.value ? "active" : ""}`}
              onClick={() => {
                typeTouched.current = true;
                setType(option.value);
                setEntry(null);
                // 语法条目默认目标是「用法」，语义才正确。
                if (option.value === "grammar") setGoals(["usage"]);
              }}
            >
              {option.label}
            </button>
          ))}
        </div>

        <label className="field-label">
          {type === "grammar" ? "语法名称" : "单词 / 词组 / 句子"}
        </label>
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
          placeholder={type === "grammar" ? "虚拟语气 / 现在完成时 / 定语从句" : "abandon / give up / It takes time."}
          autoComplete="off"
        />

        {type === "grammar" ? (
          <div className="grammar-fields">
            <label className="field-label">语法解释</label>
            <textarea
              className="note-input"
              value={grammarExplanation}
              onChange={(e) => setGrammarExplanation(e.target.value)}
              placeholder="说明这个语法的规则、用法、什么时候用……"
              rows={3}
            />
            <div className="grammar-example-row">
              <div>
                <label className="field-label">例句（英文）</label>
                <textarea
                  className="note-input"
                  value={grammarExampleEn}
                  onChange={(e) => setGrammarExampleEn(e.target.value)}
                  placeholder="If I were you, I would take the chance."
                  rows={2}
                />
              </div>
              <div>
                <label className="field-label">例句（中文）</label>
                <textarea
                  className="note-input"
                  value={grammarExampleCn}
                  onChange={(e) => setGrammarExampleCn(e.target.value)}
                  placeholder="如果我是你，我会抓住这个机会。"
                  rows={2}
                />
              </div>
            </div>
            <label className="field-label">用法提示（可选）</label>
            <input
              className="big-input"
              value={grammarTip}
              onChange={(e) => setGrammarTip(e.target.value)}
              placeholder="常见错误、易混点……"
              autoComplete="off"
            />
          </div>
        ) : (
          <div className="input-row">
            <button className="btn" onClick={() => void pasteFromClipboard()}>从剪贴板粘贴</button>
            <button className="btn" onClick={() => speak(input || "hello")}>听发音</button>
            <span style={{ fontSize: 12, color: "#9a978e" }}>回车直接保存</span>
          </div>
        )}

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

        {type !== "grammar" && (
          <div className="custom-block">
            <button className="custom-toggle" onClick={() => setCustomOpen(!customOpen)}>
              {customOpen ? "收起自定义内容" : "词典里没有？自己填含义 / 音标 / 例句"}
            </button>
            {customOpen && (
              <div className="custom-fields">
                <label className="field-label">含义（必填，词典查不到时靠它复习）</label>
                <textarea
                  className="note-input"
                  value={customMeaning}
                  onChange={(e) => setCustomMeaning(e.target.value)}
                  placeholder="比如：n. 一种罕见的蕨类植物"
                  rows={2}
                />
                <div className="grammar-example-row">
                  <div>
                    <label className="field-label">音标（可选）</label>
                    <input
                      className="big-input"
                      value={customPhonetic}
                      onChange={(e) => setCustomPhonetic(e.target.value)}
                      placeholder="/ˌɛksˈtɛntʃu/"
                      autoComplete="off"
                    />
                  </div>
                </div>
                <div className="grammar-example-row">
                  <div>
                    <label className="field-label">例句（英文，可选）</label>
                    <textarea
                      className="note-input"
                      value={customExampleEn}
                      onChange={(e) => setCustomExampleEn(e.target.value)}
                      placeholder="The species was first described in 1990."
                      rows={2}
                    />
                  </div>
                  <div>
                    <label className="field-label">例句（中文，可选）</label>
                    <textarea
                      className="note-input"
                      value={customExampleCn}
                      onChange={(e) => setCustomExampleCn(e.target.value)}
                      placeholder="这个物种于 1990 年首次被描述。"
                      rows={2}
                    />
                  </div>
                </div>
              </div>
            )}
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

        {type !== "grammar" && (
          <textarea
            className="note-input"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="备注（可选）：在哪儿看到的、为什么记它……"
          />
        )}

        <div className="input-row">
          <button className="btn primary" disabled={!input.trim()} onClick={() => void save()}>
            {type === "grammar" ? "收下这条语法" : "加入生词本"}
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
                <strong>{item.text}</strong> <span className="goal-tag">{item.type === "grammar" ? "语法" : goalSummary(item)}</span>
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
