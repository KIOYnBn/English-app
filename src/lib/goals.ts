import type { StudyGoal, StudyItem, StudyState } from "./db";

export type { StudyGoal } from "./db";

export type ReviewMode = "forward" | "reverse" | "typing" | "listening" | "cloze";

export const GOAL_LABELS: Record<StudyGoal, string> = {
  meaning: "记含义",
  pronunciation: "记读音",
  usage: "记用法",
};

export const GOAL_ORDER: StudyGoal[] = ["meaning", "pronunciation", "usage"];

export const MODE_LABELS: Record<ReviewMode, string> = {
  forward: "看词忆义",
  reverse: "看义忆词",
  typing: "打字拼写",
  listening: "听音辨词",
  cloze: "例句填空",
};

export function activeGoal(item: StudyItem, state?: StudyState): StudyGoal {
  const goals = item.goals?.length ? item.goals : (["meaning"] as StudyGoal[]);
  if (goals.length === 1) return goals[0];
  const reps = state?.card?.reps ?? 0;
  return goals[reps % goals.length];
}

export function recommendedMode(item: StudyItem, state?: StudyState): ReviewMode {
  // 语法条目用「看解释回忆名称」的正向模式，不做打字/填空。
  if (item.type === "grammar") return "forward";
  const goal = activeGoal(item, state);
  if (goal === "pronunciation") return "listening";
  if (goal === "usage") return buildCloze(item) ? "cloze" : "typing";
  return "forward";
}

export function buildCloze(item: StudyItem): string | null {
  const sentence = item.exampleEn?.trim();
  if (!sentence) return null;
  const target = item.text.trim();
  if (!target) return null;
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(^|[^a-z])${escaped}([^a-z]|$)`, "i");
  if (!pattern.test(sentence)) return null;
  return sentence.replace(pattern, "$1______$2");
}

export function goalSummary(item: StudyItem): string {
  const goals: StudyGoal[] = item.goals?.length ? item.goals : ["meaning"];
  return goals.map((goal) => GOAL_LABELS[goal]).join(" · ");
}
