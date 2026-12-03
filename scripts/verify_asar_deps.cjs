// 校验 asar 解包目录里的 Node 依赖链是否完整。
// 用法: node scripts/verify_asar_deps.cjs C:/path/to/asar_work
const fs = require('fs');
const path = require('path');

const root = process.argv[2];
if (!root) {
  console.error('用法: node scripts/verify_asar_deps.cjs <asar解包目录>');
  process.exit(1);
}

const required = ['yauzl', 'fd-slicer', 'buffer-crc32', 'pend'];
const problems = [];
const seen = new Set();

function check(name) {
  if (seen.has(name)) return;
  seen.add(name);
  const pkgPath = path.join(root, 'node_modules', name, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    problems.push(`缺少模块: ${name}`);
    return;
  }
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  } catch (e) {
    problems.push(`package.json 损坏: ${name}`);
    return;
  }
  for (const dep of Object.keys(pkg.dependencies || {})) check(dep);
}

required.forEach(check);

if (problems.length) {
  console.error('依赖校验失败:');
  problems.forEach((p) => console.error('  - ' + p));
  process.exit(1);
}
console.log('依赖校验通过:', [...seen].join(', '));
