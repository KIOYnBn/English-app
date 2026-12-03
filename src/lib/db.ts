import { openDB, type IDBPDatabase } from "idb";
import type { Card } from "ts-fsrs";

export type ItemType = "word" | "phrase" | "sentence" | "grammar";
export type ItemSource = "manual" | "dictionary" | "clipboard";
export type StudyGoal = "meaning" | "pronunciation" | "usage";

export interface StudyItem {
  id?: number;
  text: string;
  type: ItemType;
  goals: StudyGoal[];
  note: string;
  phonetic: string;
  translation: string;
  exampleEn: string;
  exampleCn: string;
  tip: string;
  createdAt: number;
  source: ItemSource;
}

export interface StudyState {
  itemId: number;
  card: Card;
  updatedAt: number;
}

export interface ReviewLog {
  id?: number;
  itemId: number;
  text: string;
  rating: number;
  reviewedAt: number;
  intervalDays: number;
}

interface Settings {
  key: string;
  value: unknown;
}

let dbPromise: Promise<IDBPDatabase> | null = null;

function db(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB("lingua-notebook", 1, {
      upgrade(database) {
        database.createObjectStore("items", { keyPath: "id", autoIncrement: true });
        database.createObjectStore("states", { keyPath: "itemId" });
        const logs = database.createObjectStore("logs", { keyPath: "id", autoIncrement: true });
        logs.createIndex("byReviewedAt", "reviewedAt");
        database.createObjectStore("settings", { keyPath: "key" });
      },
    });
  }
  return dbPromise;
}

export async function addItem(item: StudyItem, card: Card): Promise<number> {
  const database = await db();
  const tx = database.transaction(["items", "states"], "readwrite");
  const id = (await tx.objectStore("items").add(item)) as number;
  await tx.objectStore("states").put({ itemId: id, card, updatedAt: Date.now() });
  await tx.done;
  return id;
}

export async function updateItem(id: number, patch: Partial<StudyItem>): Promise<void> {
  const database = await db();
  const current = await database.get("items", id);
  if (!current) return;
  await database.put("items", { ...current, ...patch, id });
}

export async function deleteItem(id: number): Promise<void> {
  const database = await db();
  const logs = await database.getAll("logs");
  const tx = database.transaction(["items", "states", "logs"], "readwrite");
  await tx.objectStore("items").delete(id);
  await tx.objectStore("states").delete(id);
  for (const log of logs) {
    if (log.itemId === id) await tx.objectStore("logs").delete(log.id);
  }
  await tx.done;
}

function withDefaults(item: StudyItem): StudyItem {
  return { ...item, goals: item.goals?.length ? item.goals : ["meaning"] };
}

export async function listItems(): Promise<StudyItem[]> {
  const database = await db();
  const all = await database.getAll("items");
  return all.map(withDefaults).sort((a, b) => b.createdAt - a.createdAt);
}

export async function getItem(id: number): Promise<StudyItem | undefined> {
  const database = await db();
  const item = await database.get("items", id);
  return item ? withDefaults(item) : undefined;
}

export async function getState(itemId: number): Promise<StudyState | undefined> {
  const database = await db();
  return database.get("states", itemId);
}

export async function listStates(): Promise<StudyState[]> {
  const database = await db();
  return database.getAll("states");
}

export async function saveState(state: StudyState): Promise<void> {
  const database = await db();
  await database.put("states", state);
}

export async function addLog(log: ReviewLog): Promise<void> {
  const database = await db();
  await database.add("logs", log);
}

export async function listLogs(limit = 100): Promise<ReviewLog[]> {
  const database = await db();
  const all = await database.getAll("logs");
  return all.sort((a, b) => b.reviewedAt - a.reviewedAt).slice(0, limit);
}

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const database = await db();
  const row = (await database.get("settings", key)) as Settings | undefined;
  return row ? (row.value as T) : fallback;
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  const database = await db();
  await database.put("settings", { key, value });
}

export interface AggregateStats {
  total: number;
  due: number;
  newCount: number;
  learning: number;
  mastered: number;
  reviewedToday: number;
}

// 用游标逐条聚合，不把全部记录读进内存；数据量大时优势明显。
export async function aggregateStats(): Promise<AggregateStats> {
  const database = await db();
  const now = Date.now();
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const today = startOfToday.getTime();

  const stats: AggregateStats = {
    total: 0, due: 0, newCount: 0, learning: 0, mastered: 0, reviewedToday: 0,
  };

  await Promise.all([
    database.getAllKeys("items").then((keys) => { stats.total = keys.length; }),
    (async () => {
      let cursor = await database.transaction("states").store.openCursor();
      while (cursor) {
        const state = cursor.value as StudyState;
        if (new Date(state.card.due).getTime() <= now) stats.due++;
        if (state.card.state === 0) stats.newCount++;
        else if (state.card.state === 2 && state.card.stability >= 21) stats.mastered++;
        else stats.learning++;
        cursor = await cursor.continue();
      }
    })(),
    (async () => {
      let cursor = await database.transaction("logs").store.index("byReviewedAt").openCursor(
        IDBKeyRange.lowerBound(today),
      );
      while (cursor) {
        stats.reviewedToday++;
        cursor = await cursor.continue();
      }
    })(),
  ]);

  return stats;
}

export async function exportData(): Promise<{ items: StudyItem[]; states: StudyState[]; logs: ReviewLog[] }> {
  const database = await db();
  const [items, states, logs] = await Promise.all([
    database.getAll("items"),
    database.getAll("states"),
    database.getAll("logs"),
  ]);
  return { items, states, logs };
}

export async function importData(payload: {
  items: StudyItem[];
  states?: StudyState[];
  logs?: ReviewLog[];
}): Promise<void> {
  const database = await db();
  const oldItems = Array.isArray(payload.items) ? payload.items : [];
  const oldStates = Array.isArray(payload.states) ? payload.states : [];
  const oldLogs = Array.isArray(payload.logs) ? payload.logs : [];

  const tx = database.transaction(["items", "states", "logs"], "readwrite");
  await Promise.all([tx.objectStore("items").clear(), tx.objectStore("states").clear(), tx.objectStore("logs").clear()]);

  // 旧条目可能没有 id：写入后重映射 id，保证 states/logs 关联不丢。
  const idMap = new Map<number, number>();
  for (const item of oldItems) {
    const oldId = item.id;
    const copy: StudyItem = { ...item, createdAt: item.createdAt ?? Date.now(), type: item.type ?? "word", goals: item.goals ?? ["meaning"] };
    delete copy.id;
    const newId = await tx.objectStore("items").add(copy) as number;
    if (typeof oldId === "number") idMap.set(oldId, newId);
  }
  for (const state of oldStates) {
    const newItemId = idMap.get(state.itemId) ?? state.itemId;
    await tx.objectStore("states").put({ ...state, itemId: newItemId });
  }
  for (const log of oldLogs) {
    const newItemId = idMap.get(log.itemId) ?? log.itemId;
    const { id: _old, ...rest } = log;
    await tx.objectStore("logs").add({ ...rest, itemId: newItemId });
  }
  await tx.done;
}
