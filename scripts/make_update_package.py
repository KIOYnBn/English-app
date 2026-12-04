"""生成 Windows 更新包。

默认生成「增量包」：manifest.json + app.asar（约 6 MB）。
应用代码和资源都在 app.asar 里，Electron 运行时（exe/dll）不变时只需替换它。

用法:
    python scripts/make_update_package.py "更新说明"
    python scripts/make_update_package.py "更新说明" --full   # 全量包兜底
"""

import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VERSION = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
NOTES = sys.argv[1] if len(sys.argv) > 1 else "常规更新"
FULL = "--full" in sys.argv

SRC = ROOT / "release" / "win-unpacked"
ASAR = SRC / "resources" / "app.asar"

manifest = {
    "version": VERSION,
    "notes": NOTES,
    "platform": "windows",
    "mode": "full" if FULL else "asar",
}

if not SRC.exists():
    print(f"错误: 找不到应用目录 {SRC}")
    sys.exit(1)
if not ASAR.exists():
    print(f"错误: 找不到 app.asar {ASAR}")
    sys.exit(1)

if FULL:
    OUT = ROOT / f"拾词-更新包-v{VERSION}.zip"
    files = [p for p in SRC.rglob("*") if p.is_file()]
else:
    OUT = ROOT / f"拾词-更新包-v{VERSION}.zip"
    files = [ASAR]

with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
    zf.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
    for path in sorted(files):
        zf.write(path, path.relative_to(SRC).as_posix())

size_mb = OUT.stat().st_size / 1048576
print(f"更新包: {OUT}")
print(f"版本: {VERSION} | 模式: {manifest['mode']} | 文件数: {len(files) + 1}")
print(f"大小: {size_mb:.1f} MB")
