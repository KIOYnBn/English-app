import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addItem, listItems, type StudyGoal, type StudyItem } from "../lib/db";
import {
  getRelated, lookup, speak,
  type DictionaryEntry, type RelatedResult,
} from "../lib/dictionary";
import { goalSummary } from "../lib/goals";
import { itemFromEntry } from "../lib/items";
import { createCard } from "../lib/scheduler";

const EMPTY_RELATED: RelatedResult = { synonyms: [], families: [], resemble: [], roots: [] };

export default function DiscoverPage() {
  const [items, setItems] = useState<StudyItem[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [entry, setEntry] = useState<DictionaryEntry | null>(null);
  const [related, setRelated] = useState<RelatedResult>(EMPTY_RELATED);
  const [message, setMessage] = useState("");
  const messageTimer = useRef<number | null>(null);

  useEffect(() => () => { if (messageTimer.current !== null) window.clearTimeout(messageTimer.current); }, []);

  useEffect(() => {
    void listItems().then((loaded) => {
      setItems(loaded);
      if (loaded.length) setSelected((current) => current ?? loaded[0].text);
    });
  }, []);

  // 起点词严格来自生词本；关联词可临时查词发散，但入口只有已有词。
  const selectWord = useCallback((word: string) => {
    const next = lookup(word);
    if (next) {
      setSelected(word);
      setEntry(next);
      setRelated(getRelated(next.word));
      return;
    }
    // 语法等词库里没有的记录，直接从生词本的数据展示。
    const saved = items.find((item) => item.text.toLowerCase() === word.toLowerCase());
    if (saved) {
      setSelected(word);
      setEntry({
        word: saved.text,
        phonetic: saved.phonetic,
        translation: saved.translation,
        example: saved.exampleEn ? [saved.exampleEn, saved.exampleCn] : undefined,
      });
      setRelated(EMPTY_RELATED);
    }
  }, [items]);

  // 选中词或生词本内容变化时，同步刷新详情视图。
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect
    if (selected) selectWord(selected);
  }, [selected, selectWord]);

  // 搜索框只在生词本里过滤，不再全词库捞词。
  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return items.filter((item) => item.text.toLowerCase().includes(q)).slice(0, 8);
  }, [query, items]);

  const savedItem = items.find((item) => item.text.toLowerCase() === entry?.word.toLowerCase());
  const focusGoals = savedItem?.goals?.length ? savedItem.goals : ["meaning", "pronunciation", "usage"] as StudyGoal[];

  function priority(goal: StudyGoal): number {
    const index = focusGoals.indexOf(goal);
    return index === -1 ? 99 : index;
  }

  async function collect() {
    if (!entry) return;
    await addItem(itemFromEntry(entry, "dictionary", focusGoals), createCard());
    const loaded = await listItems();
    setItems(loaded);
    setSelected(entry.word);
    setMessage(`已加入生词本 · ${entry.word}`);
    if (messageTimer.current !== null) window.clearTimeout(messageTimer.current);
    messageTimer.current = window.setTimeout(() => setMessage(""), 2400);
  }

  function randomFromNotebook() {
    if (!items.length) return;
    const next = items[Math.floor(Math.random() * items.length)];
    setQuery("");
    setSelected(next.text);
  }

  const passageItems = items
    .filter((item) => item.exampleEn)
    .sort((a, b) => Number(b.goals.includes("usage")) - Number(a.goals.includes("usage")))
    .slice(0, 5);

  function wordTag(word: string) {
    const inNotebook = items.some((item) => item.text.toLowerCase() === word.toLowerCase());
    return (
      <button
        key={word}
        className={`word-tag ${inNotebook ? "" : "tag-external"}`}
        title={inNotebook ? "已在生词本" : "词库词 · 点开看看，可收下"}
        onClick={() => { setQuery(""); selectWord(word); }}
      >
        {word}{inNotebook ? " ·" : " +"}
      </button>
    );
  }

  const boxes = [
    {
      key: "meaning" as const,
      title: "同义 / 近义",
      content: related.synonyms.length ? <div>{related.synonyms.map(wordTag)}</div> : <span style={{ fontSize: 12, color: "#9a978e" }}>暂无</span>,
    },
    {
      key: "pronunciation" as const,
      title: "读音",
      content: (
        <div>
          <div>英 {entry?.rich?.uk || entry?.phonetic || "—"}　美 {entry?.rich?.us || "—"}</div>
          <button className="icon-btn" style={{ marginTop: 10 }} onClick={() => entry && speak(entry.word)}>朗读这个词</button>
        </div>
      ),
    },
    {
      key: "usage" as const,
      title: "词族 · 词形变化",
      content: related.families.length ? <div>{related.families.map(wordTag)}</div> : <span style={{ fontSize: 12, color: "#9a978e" }}>暂无</span>,
    },
    {
      key: "usage" as const,
      title: "词根线索",
      content: related.roots.length ? related.roots.map((root) => (
        <div key={root.root} style={{ marginBottom: 8, fontSize: 13 }}>
          <strong>{root.root}</strong> · {root.meaning} <span style={{ color: "#9a978e" }}>({root.origin})</span>
        </div>
      )) : <span style={{ fontSize: 12, color: "#9a978e" }}>暂无</span>,
    },
    {
      key: "pronunciation" as const,
      title: "容易混淆",
      content: related.resemble.length ? related.resemble.map((group, i) => (
        <div key={i} style={{ marginBottom: 10 }}>
          <div>{group.words.map(wordTag)}</div>
          <div className="group-note">{group.note}</div>
        </div>
      )) : <span style={{ fontSize: 12, color: "#9a978e" }}>暂无</span>,
    },
  ].sort((a, b) => priority(a.key) - priority(b.key));

  return (
    <>
      <section className="panel">
        <h2 className="panel-title">从你记下的词，走到一片词</h2>
        <p className="panel-sub">发散只从你的生词本出发。点开一个已记录的词，看它的同义、词族、易混词和词根；带 + 的是词库里的新词，可以顺手收下。</p>

        {items.length === 0 ? (
          <div className="empty">
            <strong>生词本还是空的</strong>
            先去「记录」页收下几个词，这里才能从它们开始发散。
          </div>
        ) : (
          <>
            <div className="notebook-strip">
              {items.slice(0, 40).map((item) => (
                <button
                  key={item.id}
                  className={`word-tag ${selected === item.text ? "selected" : ""}`}
                  onClick={() => { setQuery(""); setSelected(item.text); }}
                >
                  {item.text}
                </button>
              ))}
            </div>

            <input
              className="big-input"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && suggestions.length) {
                  setQuery("");
                  setSelected(suggestions[0].text);
                }
              }}
              placeholder="在已记录的词里找（输入片段即可）"
              autoComplete="off"
            />
            <div className="input-row">
              <button className="btn" onClick={randomFromNotebook}>从我的词里随机</button>
              {entry && <button className="btn" onClick={() => speak(entry.word)}>朗读</button>}
              {message && <span style={{ fontSize: 13, color: "#2f6f5e" }}>{message}</span>}
            </div>

            {query.trim() && (
              <div className="suggestions">
                {suggestions.length ? suggestions.map((item) => (
                  <button key={item.id} className="suggestion" onClick={() => { setQuery(""); setSelected(item.text); }}>
                    <strong>{item.text}</strong>
                    <span>{goalSummary(item)}</span>
                  </button>
                )) : <div className="suggestion" style={{ cursor: "default" }}>生词本里没有匹配的词</div>}
              </div>
            )}

            {entry && (
              <div className="preview-card">
                <div className="word-line">
                  <strong>{entry.word}</strong>
                  <span className="phonetic">{entry.phonetic || entry.rich?.us}</span>
                  {savedItem
                    ? <span className="goal-tag">已记录 · {goalSummary(savedItem)}</span>
                    : <button className="icon-btn" onClick={() => void collect()}>收下这个词</button>}
                </div>
                <div className="translation">{entry.translation || entry.rich?.en}</div>
                {(entry.example || entry.rich?.ex_en) && (
                  <div className="example">
                    <em>{entry.example?.[0] || entry.rich?.ex_en}</em>
                    <span>{entry.example?.[1] || entry.rich?.ex_cn}</span>
                  </div>
                )}

                <div className="related-grid">
                  {boxes.map((box, index) => (
                    <div className={`related-box ${priority(box.key) < 99 ? "focused" : ""}`} key={`${box.title}-${index}`}>
                      <h4>{box.title}{priority(box.key) < 99 && <span className="focus-badge">重点</span>}</h4>
                      {box.content}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </section>

      <section className="panel">
        <h2 className="panel-title">今日语境</h2>
        <p className="panel-sub">优先放标了「记用法」的记录，把词放回真实例句里再读一遍。</p>
        {passageItems.length === 0 ? (
          <div className="empty"><strong>还没有带例句的记录</strong>从词库里收几个词，这里就会长出一段小短文。</div>
        ) : (
          <div className="passage">
            {passageItems.map((item) => (
              <p key={item.id}>
                {item.exampleEn}
                <span>{item.exampleCn}</span>
              </p>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
