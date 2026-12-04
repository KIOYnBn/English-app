export interface RichEntry {
  uk?: string;
  us?: string;
  en?: string;
  syn?: string[];
  ex_en?: string;
  ex_cn?: string;
  tip?: string;
}

export interface DictionaryEntry {
  word: string;
  phonetic: string;
  translation: string;
  example?: [string, string];
  rich?: RichEntry;
}

export interface ResembleGroup {
  words: string[];
  note: string;
}

export interface RelatedResult {
  synonyms: string[];
  families: string[];
  resemble: ResembleGroup[];
  roots: { root: string; meaning: string; origin: string; words: string[] }[];
}

interface CoreData {
  meta: { source: string; count: number; version: number };
  words: [string, string, string][];
  examples: Record<string, [string, string]>;
  rich: Record<string, RichEntry>;
  books: { id: string; name: string }[];
}

interface RelData {
  resemble: ResembleGroup[];
  roots: Record<string, { meaning: string; origin: string; words: string[] }>;
  families: string[][];
}

let loading: Promise<void> | null = null;
let wordCount = 0;
let wordList: string[] = [];

const byWord = new Map<string, DictionaryEntry>();
const byFirstLetter = new Map<string, DictionaryEntry[]>();
const resembleIndex = new Map<string, ResembleGroup[]>();
const familyIndex = new Map<string, string[]>();
const rootIndex = new Map<string, RelatedResult["roots"]>();

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/[.!?。！？]+$/, "");
}

export function loadDictionary(): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    const [coreRes, relRes] = await Promise.all([
      fetch(`${import.meta.env.BASE_URL}data/dict-core.json`),
      fetch(`${import.meta.env.BASE_URL}data/dict-rel.json`),
    ]);
    if (!coreRes.ok || !relRes.ok) throw new Error("离线词库加载失败");
    const core: CoreData = await coreRes.json();
    const rel: RelData = await relRes.json();

    wordCount = core.meta.count ?? core.words.length;
    wordList = [];

    for (const [word, phonetic, translation] of core.words) {
      // 词库里 words 用原词（如 June），但 examples/rich 用小写键（june），
      // 统一按小写建索引，保证任意大小写输入都能命中。
      const key = word.toLowerCase();
      const entry: DictionaryEntry = {
        word,
        phonetic,
        translation,
        example: core.examples[key] ?? core.examples[word],
        rich: core.rich[key] ?? core.rich[word],
      };
      byWord.set(key, entry);
      wordList.push(word);
      const first = key[0] ?? "";
      const bucket = byFirstLetter.get(first);
      if (bucket) bucket.push(entry);
      else byFirstLetter.set(first, [entry]);
    }

    // 关联索引同样按小写建键，与 getRelated 的 normalize 查询保持一致。
    for (const group of rel.resemble) {
      for (const word of group.words) {
        const key = word.toLowerCase();
        const list = resembleIndex.get(key) ?? [];
        list.push(group);
        resembleIndex.set(key, list);
      }
    }

    for (const family of rel.families) {
      for (const word of family) {
        const key = word.toLowerCase();
        const list = familyIndex.get(key) ?? [];
        for (const other of family) {
          if (other !== word && !list.includes(other)) list.push(other);
        }
        familyIndex.set(key, list);
      }
    }

    for (const [root, info] of Object.entries(rel.roots)) {
      for (const word of info.words) {
        const key = word.toLowerCase();
        const list = rootIndex.get(key) ?? [];
        list.push({ root, ...info });
        rootIndex.set(key, list);
      }
    }

    // 原始 JSON 大对象不再常驻，索引已经持有所有需要的引用。
    // 局部变量离开作用域后由 GC 回收，常驻内存显著下降。
  })();
  return loading;
}

export function isDictionaryReady(): boolean {
  return byWord.size > 0;
}

export function lookup(raw: string): DictionaryEntry | null {
  const trimmed = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (!trimmed) return null;
  // 先按原词（含尾标点）精确查，兼容 Mr. / i.e. / etc. 和短语动词。
  const direct = byWord.get(trimmed);
  if (direct) return direct;
  const word = normalize(raw).replace(/\s+/g, " ");
  if (!word) return null;
  return byWord.get(word) ?? null;
}

export function searchDictionary(query: string, limit = 8): DictionaryEntry[] {
  const q = normalize(query).replace(/\s+/g, " ");
  if (!q) return [];
  const results: DictionaryEntry[] = [];
  const exact = byWord.get(q);
  if (exact) results.push(exact);

  // 只在首字母相同的桶里找，避免每次输入都扫描全部词条。
  const bucket = byFirstLetter.get(q[0] ?? "") ?? [];
  for (const entry of bucket) {
    if (results.length >= limit) break;
    const lower = entry.word.toLowerCase();
    if (lower === q) continue;
    if (lower.startsWith(q) || lower.includes(q)) results.push(entry);
  }
  return results;
}

export function getRelated(raw: string): RelatedResult {
  const word = normalize(raw);
  const entry = byWord.get(word);
  return {
    synonyms: entry?.rich?.syn ?? [],
    families: (familyIndex.get(word) ?? []).slice(0, 12),
    resemble: (resembleIndex.get(word) ?? []).slice(0, 3),
    roots: (rootIndex.get(word) ?? []).slice(0, 3),
  };
}

export function dictionarySize(): number {
  return wordCount;
}

export function randomWord(): DictionaryEntry | null {
  if (!wordList.length) return null;
  for (let attempt = 0; attempt < 20; attempt++) {
    const candidate = wordList[Math.floor(Math.random() * wordList.length)];
    if (candidate && candidate.length >= 4 && !candidate.includes("'")) return lookup(candidate);
  }
  return lookup(wordList[0]);
}

export function speak(text: string, rate = 0.92): void {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "en-US";
  utterance.rate = rate;
  const voices = window.speechSynthesis.getVoices();
  const preferred = voices.find((v) => /en-US/i.test(v.lang)) ?? voices.find((v) => /^en/i.test(v.lang));
  if (preferred) utterance.voice = preferred;
  window.speechSynthesis.speak(utterance);
}
