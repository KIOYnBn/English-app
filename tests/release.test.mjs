// 构建产物契约测试：只在产物存在时运行（npm run test:release）。
// 干净仓库/CI 下不运行——产物被 .gitignore 排除，不该让 npm test 失败。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const version = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version;

test("产物: asar 内版本号与 package.json 一致", () => {
  const asarPath = path.join(ROOT, "release", "win-unpacked", "resources", "app.asar");
  assert.ok(fs.existsSync(asarPath), `缺少 asar，请先构建: ${asarPath}`);
  const asar = require("@electron/asar");
  const pkg = JSON.parse(asar.extractFile(asarPath, "package.json").toString());
  assert.equal(pkg.version, version, "asar 内版本与 package.json 不一致");
});

test("产物: 增量包存在且体积合理", () => {
  const zipPath = path.join(ROOT, `拾词-更新包-v${version}.zip`);
  assert.ok(fs.existsSync(zipPath), `缺少更新包 ${zipPath}`);
  const stat = fs.statSync(zipPath);
  assert.ok(stat.size < 10 * 1024 * 1024, `增量包过大: ${(stat.size / 1048576).toFixed(1)} MB`);
});

test("产物: 增量包内容完整（manifest + app.asar）", () => {
  const zipPath = path.join(ROOT, `拾词-更新包-v${version}.zip`);
  // 检查 zip 中央目录里的文件名字符串，避免引入额外依赖。
  const names = fs.readFileSync(zipPath).toString("latin1");
  assert.ok(names.includes("manifest.json"), "增量包缺少 manifest.json");
  assert.ok(names.includes("resources/app.asar"), "增量包缺少 resources/app.asar");
});
