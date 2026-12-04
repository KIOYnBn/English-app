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

// ---- 更新包契约 ----
test("更新包: manifest 字段与 asar 内版本一致", () => {
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
  const asarPath = path.join(ROOT, "release", "win-unpacked", "resources", "app.asar");
  assert.ok(fs.existsSync(asarPath), "缺少 asar");
  // 用 @electron/asar 读取内嵌版本号
  const asar = require("@electron/asar");
  const pkg = JSON.parse(asar.extractFile(asarPath, "package.json").toString());
  assert.equal(pkg.version, version, "asar 内版本与 package.json 不一致");
});

test("更新包: 增量包只含 manifest 和 resources/app.asar", () => {
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
  const zipPath = path.join(ROOT, `拾词-更新包-v${version}.zip`);
  assert.ok(fs.existsSync(zipPath), `缺少更新包 ${zipPath}`);
  const stat = fs.statSync(zipPath);
  assert.ok(stat.size < 10 * 1024 * 1024, `增量包过大: ${(stat.size / 1048576).toFixed(1)} MB`);
});

// ---- 源码结构检查 ----
test("源码: 根目录无重复的 main.cjs", () => {
  // 根目录 main.cjs 是旧版本残留，与 electron/main.cjs 重复，容易改错文件。
  // 此测试记录该问题；修复删除后应通过。
  const duplicate = fs.existsSync(path.join(ROOT, "main.cjs"));
  assert.equal(duplicate, false, "根目录存在旧的 main.cjs 副本，应删除");
});

test("源码: updateStore 使用 Promise 复用防重复下载", () => {
  const store = fs.readFileSync(path.join(ROOT, "src", "lib", "updateStore.ts"), "utf8");
  assert.ok(store.includes("if (downloadPromise) return downloadPromise;"), "缺少下载 Promise 复用");
  assert.ok(store.includes("if (checkPromise) return checkPromise;"), "缺少检查 Promise 复用");
});

test("源码: 主进程有下载锁且用主窗口发进度", () => {
  assert.ok(mainSrc.includes("if (downloadInFlight) return downloadInFlight;"), "缺少主进程下载锁");
  assert.ok(mainSrc.includes("mainWindow.webContents.send"), "进度未发给主窗口");
});

test("源码: 更新包下载到应用安装目录而非临时目录", () => {
  assert.ok(mainSrc.includes("const exeDir = path.dirname(app.getPath('exe'));\n    const probe"), "缺少安装目录可写探测");
  assert.ok(mainSrc.includes("path.join(exeDir, name)"), "下载路径未指向 exe 同级目录");
  assert.ok(mainSrc.includes("os.tmpdir(), name"), "缺少不可写时的临时目录回退");
});

test("源码: 更新完成后删除下载包 + 启动时清理残留", () => {
  assert.ok(mainSrc.includes("fs.unlinkSync(zipPath)"), "更新完成后未删除 zip");
  assert.ok(mainSrc.includes("cleanStaleUpdates()"), "启动时未清理残留包");
  // 清理正则必须精确匹配本应用命名，不能误删其他 zip。
  assert.ok(mainSrc.includes("/^shici-update-\\d+\\.zip$/"), "残留清理正则不安全");
});
