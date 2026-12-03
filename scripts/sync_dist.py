"""把 dist 内容同步到目标目录，先清理目标的 assets/public 旧文件，避免历史版本堆积。

用法: python scripts/sync_dist.py <目标目录>
例如: python scripts/sync_dist.py android/app/src/main/assets/public
"""

import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "dist"

if len(sys.argv) < 2:
    print("用法: python scripts/sync_dist.py <目标目录>")
    sys.exit(1)

DST = Path(sys.argv[1])
if not DST.is_absolute():
    DST = ROOT / DST

if not SRC.exists():
    print(f"错误: 找不到 {SRC}，请先执行 npm run build")
    sys.exit(1)

DST.mkdir(parents=True, exist_ok=True)

# 清理旧文件，只保留 dist 里有的结构
for child in list(DST.iterdir()):
    if child.is_dir():
        shutil.rmtree(child)
    else:
        child.unlink()

for child in SRC.iterdir():
    if child.is_dir():
        shutil.copytree(child, DST / child.name)
    else:
        shutil.copy2(child, DST / child.name)

count = sum(1 for p in DST.rglob("*") if p.is_file())
print(f"已同步 {SRC} -> {DST}，共 {count} 个文件")
