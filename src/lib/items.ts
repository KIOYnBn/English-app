import type { ItemSource, ItemType, StudyGoal, StudyItem } from "./db";
import type { DictionaryEntry } from "./dictionary";

export function detectType(text: string): ItemType {
  const value = text.trim();
  if (/[.!?。！？]/.test(value) || value.split(/\s+/).length > 5) return "sentence";
  if (/\s/.test(value)) return "phrase";
  return "word";
}

export function itemFromEntry(
  entry: DictionaryEntry,
  source: ItemSource = "dictionary",
  goals: StudyGoal[] = ["meaning"],
): StudyItem {
  return {
    text: entry.word,
    type: detectType(entry.word),
    goals: goals.length ? goals : ["meaning"],
    note: "",
    phonetic: entry.phonetic || entry.rich?.us || "",
    translation: entry.translation || entry.rich?.en || "",
    exampleEn: entry.example?.[0] || entry.rich?.ex_en || "",
    exampleCn: entry.example?.[1] || entry.rich?.ex_cn || "",
    tip: entry.rich?.tip || "",
    createdAt: Date.now(),
    source,
  };
}

// 语法记录：text=语法名称，translation=解释，exampleEn/Cn=例句，tip=用法提示。
export function itemFromGrammar(
  name: string,
  explanation: string,
  exampleEn: string,
  exampleCn: string,
  tip: string,
  goals: StudyGoal[] = ["usage"],
): StudyItem {
  return {
    text: name.trim(),
    type: "grammar",
    goals: goals.length ? goals : ["usage"],
    note: "",
    phonetic: "",
    translation: explanation.trim(),
    exampleEn: exampleEn.trim(),
    exampleCn: exampleCn.trim(),
    tip: tip.trim(),
    createdAt: Date.now(),
    source: "manual",
  };
}

export function itemFromText(
  text: string,
  source: ItemSource = "manual",
  goals: StudyGoal[] = ["meaning"],
): StudyItem {
  const value = text.trim();
  return {
    text: value,
    type: detectType(value),
    goals: goals.length ? goals : ["meaning"],
    note: "",
    phonetic: "",
    translation: "",
    exampleEn: "",
    exampleCn: "",
    tip: "",
    createdAt: Date.now(),
    source,
  };
}

export function editDistance(a: string, b: string): number {
  const left = a.toLowerCase();
  const right = b.toLowerCase();
  const dp = Array.from({ length: left.length + 1 }, (_, i) =>
    Array.from({ length: right.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= left.length; i++) {
    for (let j = 1; j <= right.length; j++) {
      dp[i][j] = left[i - 1] === right[j - 1]
        ? dp[i - 1][j - 1]
        : Math.min(dp[i - 1][j - 1], dp[i - 1][j], dp[i][j - 1]) + 1;
    }
  }
  return dp[left.length][right.length];
}
