# 拾词 · 离线英语积累本

随手记下，到期再见。一个完全离线的英语学习软件，支持 Web 与 Windows 桌面版。

## 直接运行 Windows 版

**最省事（推荐）**：解压 `拾词-免安装版.zip`，双击里面的 `拾词.exe` 即用，不经过安装程序。

**用安装包**：把 `ShiciSetup-1.0.0.exe` 先复制到**纯英文路径**（如桌面 `C://Users//你的用户名//Desktop//`）再双击安装。⚠️ 不要直接在项目目录（含中文/空格）双击，会报 `NSIS Error: Error writing temporary file`。安装后自动创建桌面和开始菜单快捷方式，卸载入口在「开始菜单 → 拾词」。

旧的 `拾词-Setup-1.0.0.exe` 已废弃（中文路径下会报错），请用上面两个。

**数据和 exe 在同一个文件夹**：所有学习数据写在 exe 旁边的 `data/` 目录里（IndexedDB）。整个应用是自包含的绿色软件——直接删掉应用文件夹（或解压出来的整个目录）就等于彻底卸载，不会在系统其他地方留下数据。

## 开发

```bash
npm install          # 安装依赖
npm run dev          # Web 开发模式
npm run build        # 构建 Web 版到 dist/
npm run preview      # 预览 Web 版
npm run electron:build  # 重新构建 Windows 安装包
```

## 数据说明

- 离线词库来自 ECDICT 开源语料，14,956 词 + 中英例句 + 词根/词族/近形词数据，已打包进应用，无需联网。
- 学习记录、复习进度（FSRS 排程）全部保存在本机 IndexedDB，无账号、无云端同步。
- 可在应用底部「导出备份 / 导入备份」迁移数据。

## 目录结构

- `src/` — React 前端（记录 / 复习 / 发散三个页面）
- `electron/main.cjs` — Electron 主进程，注册本地协议加载打包页面
- `scripts/build_dict.py` — 从 ECDICT 衍生数据生成前端词库 JSON
- `scripts/make_icon.py` — 生成 Windows 图标
- `scripts/installer.nsi` — NSIS 安装包脚本
- `scripts/build_windows.sh` — Windows 版一键构建脚本
- `scripts/verify_asar_deps.cjs` — 校验 Electron 依赖链完整性（改动 Node 依赖后务必运行）
- `scripts/sync_dist.py` — 同步前端资源到 Android/asar 工作目录（会先清空目标，避免历史版本堆积；禁止直接用 cp -r）

## Android 版

- 安装包：`拾词-debug.apk`（5.8 MB）。传到安卓手机，允许「安装未知来源应用」后点击安装即可。
- debug 版用系统默认调试签名，仅供自己使用，不能上架应用商店。
- Android 工程在 `android/`，由 Capacitor 生成；重新构建运行 `bash scripts/build_android.sh`。
- 构建工具链已装在 `C:/DevTools/`（JDK 17、Gradle 8.2.1、Android SDK），工程里已配好镜像源。

## 版本更新（v1.1.0 新增，当前 v1.2.8）

应用从 GitHub Releases 联网检查更新，仓库：`KIOYnBn/English-app`（公开）。

- 启动时自动检查新版本，也可在「设置」页手动点「检查更新」
- 发现新版本后显示版本号和更新说明，点「更新到 vX.Y.Z」即可下载安装
- 新版本安装到与旧版本平级的 `拾词-vX.Y.Z` 目录，学习数据自动复制过去；打开新版本后旧目录自动删除，快捷方式自动指向新版

**发布新版本的完整步骤**见 `发布更新指南.md`。安卓版更新仍是拿到新版 APK 覆盖安装，数据自动保留。

**上传 GitHub 注意**：仓库有 100 MB 单文件限制，安装包/更新包/APK 已在 `.gitignore` 中排除，不要提交；这些大文件作为 **Release 附件**上传（上限 2 GB）。源码仓库约 11 MB。
