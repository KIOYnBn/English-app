#!/usr/bin/env bash
# 构建 Windows 桌面软件：先生成 Electron 应用目录，再用 NSIS 封装安装包。
set -u

cd "$(dirname "$0")/.." || exit 1

echo "[1/4] 构建前端"
npm run build || exit 1

echo "[2/4] 生成 Electron 应用目录"
# electron-builder 在没有代码签名证书时会尝试联网下载签名工具；
# 这里只需 win-unpacked 目录，签名失败不影响产物，忽略其退出码。
env -u ELECTRON_RUN_AS_NODE \
  ELECTRON_CACHE="${ELECTRON_CACHE:-$HOME/.cache/electron}" \
  CSC_IDENTITY_AUTO_DISCOVERY=false \
  node node_modules/electron-builder/out/cli/cli.js --win --dir >/dev/null 2>&1 || true

# electron-builder 在无签名证书时可能中途失败，留下残缺目录，必须校验完整性。
FILE_COUNT=$(find release/win-unpacked -type f 2>/dev/null | wc -l)
if [ ! -f release/win-unpacked/拾词.exe ] || [ "$FILE_COUNT" -lt 60 ]; then
  echo "错误：Electron 应用目录不完整（仅 $FILE_COUNT 个文件）。"
  echo "请从缓存的 electron zip 重新解包运行时，再放入 resources/app.asar。"
  exit 1
fi
echo "应用目录完整：$FILE_COUNT 个文件"

echo "[3/4] 生成应用图标"
python scripts/make_icon.py || exit 1

echo "[4/4] 封装 NSIS 安装包"
MAKENSIS="$HOME/AppData/Local/tauri/NSIS/makensis.exe"
if [ ! -f "$MAKENSIS" ]; then
  echo "错误：未找到 NSIS 编译器 $MAKENSIS"
  exit 1
fi
cp scripts/installer.nsi ./installer-build.nsi
"$MAKENSIS" -INPUTCHARSET UTF8 -DSRC_DIR="release/win-unpacked" installer-build.nsi || exit 1
rm -f installer-build.nsi

ls -lh 拾词-Setup-*.exe
echo "完成：安装包已生成在项目根目录。"
