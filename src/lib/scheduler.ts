import { createEmptyCard, fsrs, Rating, type Card, type Grade } from "ts-fsrs";
import {
  addLog,
  aggregateStats,
  getState,
  listItems,
  listStates,
  saveState,
  type StudyItem,
  type StudyState,
} from "./db";

const scheduler = fsrs({
  request_retention: 0.9,
  maximum_interval: 36500,
  enable_fuzz: false,
  enable_short_term: true,
  learning_steps: ["1m", "10m"],
  relearning_steps: ["10m"],
});

export function createCard(): Card {
  return createEmptyCard(new Date());
}

export interface QueueEntry {
  item: StudyItem;
  state: StudyState;
}

export async function getDueQueue(): Promise<QueueEntry[]> {
  const [items, states] = await Promise.all([listItems(), listStates()]);
  const stateMap = new Map(states.map((s) => [s.itemId, s]));
  const now = Date.now();
  const queue: QueueEntry[] = [];
  for (const item of items) {
    const state = stateMap.get(item.id!);
    if (!state) continue;
    if (new Date(state.card.due).getTime() <= now) {
      queue.push({ item, state });
    }
  }
  return queue.sort((a, b) => new Date(a.state.card.due).getTime() - new Date(b.state.card.due).getTime());
}

export async function gradeItem(itemId: number, rating: Rating): Promise<Card | null> {
  const state = await getState(itemId);
  if (!state) return null;
  const now = new Date();
  const result = scheduler.next(state.card, now, rating as Grade);
  await saveState({ ...state, card: result.card, updatedAt: now.getTime() });
  await addLog({
    itemId,
    text: "",
    rating,
    reviewedAt: now.getTime(),
    intervalDays: result.card.scheduled_days ?? 0,
  });
  return result.card;
}

export function ratingFromTyping(typos: number, seconds: number): Rating {
  if (typos === 0 && seconds <= 8) return Rating.Easy;
  if (typos <= 1) return Rating.Good;
  if (typos <= 3) return Rating.Hard;
  return Rating.Again;
}

export interface StudyStats {
  total: number;
  due: number;
  newCount: number;
  learning: number;
  mastered: number;
  reviewedToday: number;
}

export async function getStats(): Promise<StudyStats> {
  return aggregateStats();
}

export function formatInterval(card: Card): string {
  const days = card.scheduled_days ?? 0;
  if (days < 1) return "不到 1 天";
  if (days < 30) return `${Math.round(days)} 天`;
  if (days < 365) return `${(days / 30).toFixed(1)} 个月`;
  return `${(days / 365).toFixed(1)} 年`;
}

export { Rating };
