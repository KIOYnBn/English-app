#!/usr/bin/env bash
# 构建 Android APK（已配置好本机工具链路径）。
set -u
cd "$(dirname "$0")/.." || exit 1

export JAVA_HOME="C:/DevTools/jdk-17"
export ANDROID_HOME="C:/DevTools/android-sdk"

echo "[1/3] 构建前端"
npm run build || exit 1

echo "[2/3] 同步到 Android 工程"
env -u ELECTRON_RUN_AS_NODE npx cap sync android || exit 1

echo "[3/3] 构建 APK"
cd android || exit 1
cmd //c "set JAVA_HOME=C://DevTools//jdk-17&& set ANDROID_HOME=C://DevTools//android-sdk&& C://DevTools//gradle-8.2.1//bin//gradle.bat assembleDebug --no-daemon" || exit 1

APK="$(pwd)/app/build/outputs/apk/debug/app-debug.apk"
if [ -f "$APK" ]; then
  cp "$APK" ../拾词-debug.apk
  echo "完成：拾词-debug.apk 已生成在项目根目录。"
else
  echo "构建失败，未找到 APK。"
  exit 1
fi
