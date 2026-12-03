"""生成 Windows 更新包：manifest.json + 完整应用文件，打成 zip。"""

import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VERSION = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]

NOTES = sys.argv[1] if len(sys.argv) > 1 else "常规更新"

SRC = ROOT / "release" / "win-unpacked"
OUT = ROOT / f"拾词-更新包-v{VERSION}.zip"

manifest = {
    "version": VERSION,
    "notes": NOTES,
    "platform": "windows",
}

with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
    zf.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
    for path in sorted(SRC.rglob("*")):
        if path.is_file():
            zf.write(path, path.relative_to(SRC).as_posix())

print(f"更新包: {OUT}")
print(f"版本: {VERSION}")
print(f"文件数: {sum(1 for p in SRC.rglob('*') if p.is_file()) + 1}")
