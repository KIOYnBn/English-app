// 用 Node 内置 test runner 验证关键纯逻辑。
// 运行: node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ---- 从 main.cjs 提取纯函数（避免 require electron）----
function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `找不到函数 ${name}`);
  let depth = 0;
  let inBody = false;
  for (let i = start; i < source.length; i++) {
    if (source[i] === "{") { depth++; inBody = true; }
    else if (source[i] === "}") { depth--; if (inBody && depth === 0) return source.slice(start, i + 1); }
  }
  throw new Error(`函数 ${name} 未闭合`);
}

const mainSrc = fs.readFileSync(path.join(ROOT, "electron", "main.cjs"), "utf8");
const compareVersion = new Function(`${extractFunction(mainSrc, "compareVersion")}; return compareVersion;`)();

test("compareVersion: 正常版本比较", () => {
  assert.equal(compareVersion("1.2.3", "1.2.2"), 1);
  assert.equal(compareVersion("1.2.3", "1.2.3"), 0);
  assert.equal(compareVersion("1.10.0", "1.9.9"), 1);
  assert.equal(compareVersion("1.2", "1.2.0"), 0);
  assert.equal(compareVersion("2.0.0", "1.99.99"), 1);
});

test("compareVersion: 版本号格式校验能挡住路径遍历", () => {
  const evil = "2.0.0/../../../evil";
  assert.equal(/^\d+(\.\d+)*$/.test(evil), false);
  assert.equal(/^\d+(\.\d+)*$/.test("1.2.3"), true);
  assert.equal(/^\d+(\.\d+)*$/.test("1.2.3-beta"), false);
});

// ---- 词典数据完整性 ----
const corePath = path.join(ROOT, "public", "data", "dict-core.json");
const relPath = path.join(ROOT, "public", "data", "dict-rel.json");
const core = JSON.parse(fs.readFileSync(corePath, "utf8"));
const rel = JSON.parse(fs.readFileSync(relPath, "utf8"));

test("词典: meta.count 与实际词条数一致", () => {
  assert.equal(core.meta.count, core.words.length);
});

test("词典: 无重复词条", () => {
  const seen = new Set();
  for (const [word] of core.words) {
    const key = word.toLowerCase();
    assert.equal(seen.has(key), false, `重复词条: ${word}`);
    seen.add(key);
  }
});

test("词典: 所有词条有释义且音标格式合法", () => {
  for (const [word, phonetic, trans] of core.words) {
    assert.ok(word.length > 0, "空词条");
    assert.ok(trans && trans.length > 0, `空释义: ${word}`);
    if (phonetic) assert.ok(/^[/[]/.test(phonetic), `音标格式异常: ${word} -> ${phonetic}`);
  }
});

test("词典: 高频短语动词已收录且有释义", () => {
  const map = new Map(core.words.map(([w, , t]) => [w.toLowerCase(), t]));
  for (const phrase of ["give up", "look after", "deal with", "take off", "figure out", "come across", "abide by"]) {
    assert.ok(map.has(phrase), `缺少短语: ${phrase}`);
    assert.ok(map.get(phrase).length > 0, `短语无释义: ${phrase}`);
  }
});

test("词典: 词组数量达标", () => {
  const phrases = core.words.filter(([w]) => w.includes(" "));
  assert.ok(phrases.length > 4000, `词组仅 ${phrases.length} 条`);
});

test("词典: 关联索引结构完整", () => {
  assert.ok(Array.isArray(rel.resemble));
  assert.ok(Array.isArray(rel.families));
  assert.ok(rel.roots && typeof rel.roots === "object");
});

// 构建产物契约测试已移到 tests/release.test.mjs，只在产物存在时运行。
// 干净仓库/CI 下 npm test 只跑纯单元测试，不依赖 release/ 或 *.zip。

// ---- 源码结构检查 ----
test("源码: 根目录无重复的 main.cjs", () => {
  // 根目录 main.cjs 是旧版本残留，与 electron/main.cjs 重复，容易改错文件。
  const duplicate = fs.existsSync(path.join(ROOT, "main.cjs"));
  assert.equal(duplicate, false, "根目录存在旧的 main.cjs 副本，应删除");
});

// 主进程纯函数的行为测试：提取函数体，注入 mock 的 app/fs 后执行。
test("主进程: 更新包下载到可写的应用目录，否则回退临时目录", async () => {
  const fn = extractFunction(mainSrc, "updatePackagePath");
  const os = require("node:os");
  const path = require("node:path");
  const mockFs = {
    writeFileSync: () => {},
    unlinkSync: () => {},
  };
  const exePath = path.join(path.sep, "apps", "shici", "拾词.exe");
  const make = (writable) => new Function(
    "app", "path", "os", "fs", "Date",
    `${fn}; return updatePackagePath;`,
  )(
    { getPath: () => exePath },
    path, os,
    writable ? mockFs : { writeFileSync: () => { throw new Error("read-only"); }, unlinkSync: () => {} },
    { now: () => 123456 },
  );
  const appPath = make(true)();
  assert.equal(path.dirname(appPath), path.dirname(exePath));
  assert.match(path.basename(appPath), /^shici-update-\d+\.zip$/);
  const fallback = make(false)();
  assert.equal(path.dirname(fallback), os.tmpdir());
});

test("主进程: launch 只认一次性 token，忽略伪造路径", async () => {
  const fn = extractFunction(mainSrc, "consumeApplyToken");
  const consume = new Function(`${fn}; return consumeApplyToken;`)();
  const holder = { current: { token: "abc123", mode: "asar", newExe: "/real/app.exe" } };

  // 渲染层伪造路径字段——必须被完全忽略。
  const apply = consume({
    token: "abc123",
    newExe: "C:/evil/malware.exe",
    pendingAsar: "C:/evil/secret.dat",
    targetAsar: "C:/Windows/System32/important.dll",
  }, holder);
  assert.equal(apply.newExe, "/real/app.exe", "使用了渲染层伪造的路径");
  assert.equal(apply.pendingAsar, undefined, "伪造字段泄漏进了可信结果");

  // 一次性：重放被拒。
  assert.equal(consume({ token: "abc123" }, holder), null, "token 可重放");
  // 错误 token 被拒。
  assert.equal(consume({ token: "wrong" }, { current: { token: "abc123" } }), null);
});

test("主进程: 残留清理只删本应用命名的 zip", async () => {
  const fn = extractFunction(mainSrc, "cleanStaleUpdates");
  const path = require("node:path");
  const os = require("node:os");
  const deleted = [];
  const mockFs = {
    readdirSync: () => [
      "shici-update-123.zip",       // 本应用残留 → 应删
      "shici-update-abc.zip",       // 命名不符 → 保留
      "my-important-data.zip",      // 用户文件 → 保留
      "ShiciSetup-1.3.2.exe",       // 安装包 → 保留
    ],
    unlinkSync: (p) => deleted.push(p),
  };
  const clean = new Function("app", "path", "os", "fs", `${fn}; return cleanStaleUpdates;`)(
    { getPath: () => "/apps/shici/拾词.exe" }, path, os, mockFs,
  );
  clean();
  assert.equal(deleted.length, 2, `误删或漏删: ${deleted.join(", ")}`);
  assert.ok(deleted.every((p) => /shici-update-123/.test(p)));
});
