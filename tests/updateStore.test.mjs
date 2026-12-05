// updateStore 行为测试：验证快照语义、下载防重入、状态机竞态。
// 每个用例独立加载模块（用唯一文件名破缓存），避免共享模块状态导致用例间耦合。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// 读取真实源码，把 import 换成 mock 注入点；其余交给 Node strip-types。
const source = fs.readFileSync(path.join(ROOT, "src", "lib", "updateStore.ts"), "utf8")
  .replace(
    /import \{ desktopUpdater[^}]*\} from "\.\/updater";/,
    "const desktopUpdater = () => globalThis.__mockUpdater;",
  );

let loadSeq = 0;
async function freshStore(overrides = {}) {
  const calls = { check: 0, download: 0 };
  const base = {
    getVersion: async () => "1.3.0",
    check: async () => ({
      ok: true,
      data: {
        currentVersion: "1.3.0",
        newVersion: "1.3.2",
        notes: "test",
        publishedAt: "2026-01-01",
        canUpdate: true,
        hasAsset: true,
        assetName: "update.zip",
        downloadUrl: "https://example.test/update.zip",
      },
    }),
    downloadAndInstall: async () => ({ ok: true, data: { mode: "asar", version: "1.3.2", newExe: "/app.exe" } }),
    launch: async () => {},
    ...overrides,
  };
  globalThis.__mockUpdater = {
    getVersion: base.getVersion,
    launch: base.launch,
    check: async (...args) => { calls.check++; return base.check(...args); },
    downloadAndInstall: async (...args) => { calls.download++; return base.downloadAndInstall(...args); },
  };
  const tmpFile = path.join(ROOT, "tests", `.updateStore.test.tmp-${loadSeq++}.ts`);
  fs.writeFileSync(tmpFile, source, "utf8");
  try {
    return { store: await import(pathToFileURL(tmpFile).href), calls };
  } finally {
    fs.unlinkSync(tmpFile);
  }
}

test("getState 在状态变化时返回新引用（React 重渲染的前提）", async () => {
  const { store } = await freshStore();
  const before = store.getState();
  await store.checkUpdate();
  const after = store.getState();
  assert.notEqual(after, before, "快照引用未变化，useSyncExternalStore 不会触发重渲染");
  assert.equal(after.phase, "found");
});

test("下载中重复调用只下一次，进度更新产生新快照", async () => {
  let progressCb;
  let finish;
  const { store } = await freshStore({
    downloadAndInstall: async (_url, onProgress) => {
      progressCb = onProgress;
      await new Promise((r) => { finish = r; });
      return { ok: true, data: { mode: "asar", version: "1.3.2", newExe: "/app.exe" } };
    },
  });
  await store.checkUpdate();
  const p1 = store.installUpdate();
  const p2 = store.installUpdate();
  const p3 = store.installUpdate();
  assert.equal(p1, p2);
  assert.equal(p2, p3);
  assert.equal(store.getState().phase, "downloading");

  const before = store.getState();
  progressCb({ percent: 50 });
  assert.notEqual(store.getState(), before, "进度更新未产生新快照");
  assert.equal(store.getState().progress.percent, 50);

  finish();
  await Promise.all([p1, p2, p3]);
  assert.equal(store.getState().phase, "done");
  assert.equal(store.getState().result.version, "1.3.2");
});

test("下载中静默检查失败不覆盖 downloading 状态（状态机竞态回归）", async () => {
  let finish;
  const { store } = await freshStore({
    downloadAndInstall: async () => {
      await new Promise((r) => { finish = r; });
      return { ok: true, data: { mode: "asar", version: "1.3.2", newExe: "/app.exe" } };
    },
  });
  await store.checkUpdate();
  const p = store.installUpdate();
  assert.equal(store.getState().phase, "downloading");

  // 下载进行中，一次失败的静默检查（如网络抖动）。
  globalThis.__mockUpdater.check = async () => ({ ok: false, error: "network" });
  await store.checkUpdate();
  assert.equal(store.getState().phase, "downloading", "失败检查把 downloading 覆盖了");

  // 显式检查（非静默）抛异常同样不能覆盖。
  globalThis.__mockUpdater.check = async () => { throw new Error("boom"); };
  await store.checkUpdate(false);
  assert.equal(store.getState().phase, "downloading", "异常检查把 downloading 覆盖了");

  finish();
  await p;
  assert.equal(store.getState().phase, "done");
});

test("done 阶段发现新版本回到 found 并清空旧结果", async () => {
  const { store } = await freshStore();
  await store.checkUpdate();
  await store.installUpdate();
  assert.equal(store.getState().phase, "done");
  assert.ok(store.getState().result);

  globalThis.__mockUpdater.check = async () => ({
    ok: true,
    data: {
      currentVersion: "1.3.0", newVersion: "1.3.3", notes: "newer", publishedAt: "2026-01-02",
      canUpdate: true, hasAsset: true, assetName: "u.zip", downloadUrl: "https://example.test/u2.zip",
    },
  });
  await store.checkUpdate();
  assert.equal(store.getState().phase, "found", "新版本未让状态回到 found");
  assert.equal(store.getState().result, null, "旧 result 未清空");
  assert.equal(store.getState().info.newVersion, "1.3.3");

  // 新版本已就位后可再次发起下载，且 URL 用的是新版本的。
  let usedUrl;
  globalThis.__mockUpdater.downloadAndInstall = async (url) => {
    usedUrl = url;
    return { ok: true, data: { mode: "asar", version: "1.3.3", newExe: "/app.exe" } };
  };
  await store.installUpdate();
  assert.equal(usedUrl, "https://example.test/u2.zip", "下载了旧版本的包");
  assert.equal(store.getState().result.version, "1.3.3");
});

test("done 阶段相同版本检查不丢掉「完成更新」按钮", async () => {
  const { store } = await freshStore();
  await store.checkUpdate();
  await store.installUpdate();
  assert.equal(store.getState().phase, "done");
  const result = store.getState().result;

  await store.checkUpdate();
  assert.equal(store.getState().phase, "done");
  assert.equal(store.getState().result, result);
});
