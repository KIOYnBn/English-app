const { app, BrowserWindow, protocol, shell, Menu, dialog, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const https = require('https');
const yauzl = require('yauzl');
const { promisify } = require('util');
const { pipeline } = require('stream');

const pipelineAsync = promisify(pipeline);
const openZip = promisify(yauzl.open);
const crypto = require('crypto');

const SCHEME = 'shici';
const ROOT_URL = `${SCHEME}://local/`;

// 降低 Electron 常驻内存与启动开销。
app.commandLine.appendSwitch('disable-features', 'Translate,MediaRouter,BackForwardCache');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

const UPDATE_SOURCE = {
  owner: 'KIOYnBn',
  repo: 'English-app',
  assetSuffix: '.zip',
};
const API_LATEST = `https://api.github.com/repos/${UPDATE_SOURCE.owner}/${UPDATE_SOURCE.repo}/releases/latest`;

// 下载锁：防止页面切换/重复点击导致同一个更新包被下载多次。
let downloadInFlight = null;

// launch-version 的可信结果：主进程保存自己推导的路径，渲染层只传 token 回来。
// 防止渲染进程被攻破后借 launch IPC 覆盖任意文件、启动任意 exe。
const applyHolder = { current: null };

// 校验并消费一次性 token。传入的 result 里任何路径字段都被忽略。
// 提取成纯函数便于测试 IPC 信任边界。
function consumeApplyToken(result, holder) {
  const token = result && typeof result === 'object' ? result.token : null;
  if (!token || !holder.current || token !== holder.current.token) return null;
  const apply = holder.current;
  holder.current = null; // 一次性使用，防重放。
  return apply;
}

// 让所有数据（IndexedDB 等）落在 exe 同级的 data 目录，删文件夹即彻底卸载。
try {
  const exeDir = path.dirname(app.getPath('exe'));
  app.setPath('userData', path.join(exeDir, 'data'));
} catch (error) {
  console.error('设置用户数据目录失败，使用默认位置', error);
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      bypassCSP: true,
      stream: true,
    },
  },
]);

function httpGet(url, redirects = 0, isDownload = false) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) return reject(new Error('重定向次数过多'));
    https.get(url, {
      headers: {
        'User-Agent': 'Shici-Updater',
        Accept: isDownload ? 'application/octet-stream' : 'application/vnd.github+json',
      },
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(httpGet(res.headers.location, redirects + 1, isDownload));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      resolve(res);
    }).on('error', reject);
  });
}

async function fetchJson(url) {
  const res = await httpGet(url);
  let data = '';
  for await (const chunk of res) data += chunk;
  return JSON.parse(data);
}

function compareVersion(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

// 注意：yauzl 的 lazyEntries 在读完所有条目触发 end 时会自动关闭 zipFile，
// 此后 openReadStream 会报 "closed"。所以解压必须在遍历条目的过程中同步进行。
function extractZip(zipPath, destRoot, onEntry) {
  return new Promise((resolve, reject) => {
    openZip(zipPath, { lazyEntries: true }, (err, zipFile) => {
      if (err) return reject(err);
      const root = path.resolve(destRoot);
      let settled = false;
      const fail = (e) => {
        if (settled) return;
        settled = true;
        try { zipFile.close(); } catch { /* 已关闭 */ }
        reject(e);
      };
      const next = () => {
        if (settled) return;
        try { zipFile.readEntry(); } catch (e) { fail(e); }
      };
      zipFile.on('entry', (entry) => {
        const target = path.resolve(root, entry.fileName);
        if (target !== root && !target.startsWith(root + path.sep)) return fail(new Error('非法路径'));
        if (/\/$/.test(entry.fileName)) {
          fs.mkdir(target, { recursive: true }, (e) => { if (e) fail(e); else next(); });
          return;
        }
        zipFile.openReadStream(entry, (e, stream) => {
          if (e) return fail(e);
          stream.on('error', fail);
          fs.mkdir(path.dirname(target), { recursive: true }, (mkErr) => {
            if (mkErr) { stream.destroy(); return fail(mkErr); }
            pipelineAsync(stream, fs.createWriteStream(target))
              .then(() => {
                // UI 回调不能影响解压流程（窗口关闭时 sender 可能已销毁）。
                if (onEntry) { try { onEntry(entry); } catch { /* 忽略 UI 回调异常 */ } }
                next();
              })
              .catch(fail);
          });
        });
      });
      zipFile.on('end', () => {
        if (!settled) { settled = true; resolve(); }
      });
      zipFile.on('error', fail);
      next();
    });
  });
}

// 只读 manifest.json，不解压其他文件。
function readManifest(zipPath) {
  return new Promise((resolve, reject) => {
    openZip(zipPath, { lazyEntries: true }, (err, zipFile) => {
      if (err) return reject(err);
      let found = false;
      let settled = false;
      const fail = (e) => {
        if (settled) return;
        settled = true;
        try { zipFile.close(); } catch { /* 已关闭 */ }
        reject(e);
      };
      const next = () => { if (!settled) { try { zipFile.readEntry(); } catch (e) { fail(e); } } };
      zipFile.on('entry', (entry) => {
        if (entry.fileName !== 'manifest.json') { next(); return; }
        found = true;
        zipFile.openReadStream(entry, (e, stream) => {
          if (e) return fail(e);
          stream.on('error', fail);
          let data = '';
          stream.on('data', (chunk) => { data += chunk; });
          stream.on('end', () => {
            if (settled) return;
            settled = true;
            try { zipFile.close(); } catch { /* 已关闭 */ }
            try { resolve(JSON.parse(data)); } catch (parseErr) { reject(parseErr); }
          });
        });
      });
      zipFile.on('end', () => {
        if (!settled && !found) { settled = true; try { zipFile.close(); } catch { /* 已关闭 */ } reject(new Error('更新包缺少 manifest.json')); }
      });
      zipFile.on('error', fail);
      next();
    });
  });
}

function copyDir(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const s = path.join(src, name);
    const d = path.join(dest, name);
    const stat = fs.statSync(s);
    if (stat.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

async function inspectUpdate(zipPath) {
  if (!fs.existsSync(zipPath)) throw new Error('找不到更新包');
  const manifest = await readManifest(zipPath);
  const currentVersion = require('../package.json').version;
  return {
    currentVersion,
    newVersion: manifest.version,
    notes: manifest.notes || '',
    platform: manifest.platform || 'windows',
    mode: manifest.mode === 'full' ? 'full' : 'asar',
    canUpdate: compareVersion(manifest.version, currentVersion) > 0,
  };
}

async function checkGithubUpdate() {
  const currentVersion = require('../package.json').version;
  let release;
  try {
    release = await fetchJson(API_LATEST);
  } catch (error) {
    if (String(error.message).includes('404')) {
      return { ok: true, data: { currentVersion, noRelease: true } };
    }
    return { ok: false, error: `无法连接 GitHub：${error.message}` };
  }
  if (!release || !release.tag_name) {
    return { ok: true, data: { currentVersion, noRelease: true } };
  }
  const newVersion = String(release.tag_name).replace(/^v/i, '');
  // 只认「名字里带 -v数字.数字.数字.zip」的更新包，排除免安装版/安装包；
  // 兼容中文名被上传编码破坏的情况（如 -.-v1.2.0.zip）。
  const asset = (release.assets || [])
    .filter((a) => /-v\d+\.\d+\.\d+\.zip$/i.test(a.name) && !/免安装|setup/i.test(a.name))
    .sort((a, b) => compareVersion(
      (a.name.match(/v(\d+\.\d+\.\d+)/i) || [])[1] || '0',
      (b.name.match(/v(\d+\.\d+\.\d+)/i) || [])[1] || '0',
    ))[0];
  return {
    ok: true,
    data: {
      currentVersion,
      newVersion,
      notes: release.body || '',
      publishedAt: release.published_at,
      canUpdate: compareVersion(newVersion, currentVersion) > 0,
      hasAsset: Boolean(asset),
      assetName: asset ? asset.name : '',
      downloadUrl: asset ? asset.browser_download_url : '',
    },
  };
}

// 下载到应用安装目录（exe 同级），用户可见可控；不可写时回退到系统临时目录。
function updatePackagePath() {
  const name = `shici-update-${Date.now()}.zip`;
  try {
    const exeDir = path.dirname(app.getPath('exe'));
    const probe = path.join(exeDir, '.shici-write-test');
    fs.writeFileSync(probe, '');
    fs.unlinkSync(probe);
    return path.join(exeDir, name);
  } catch {
    return path.join(os.tmpdir(), name);
  }
}

// 清理上次更新中断时残留的下载包（只删本应用生成的固定命名文件）。
function cleanStaleUpdates() {
  try {
    const exeDir = path.dirname(app.getPath('exe'));
    for (const name of fs.readdirSync(exeDir)) {
      if (/^shici-update-\d+\.zip$/.test(name)) {
        try { fs.unlinkSync(path.join(exeDir, name)); } catch { /* 文件可能被占用 */ }
      }
    }
  } catch { /* 目录不可读时忽略 */ }
  try {
    for (const name of fs.readdirSync(os.tmpdir())) {
      if (/^shici-update-\d+\.zip$/.test(name)) {
        try { fs.unlinkSync(path.join(os.tmpdir(), name)); } catch { /* 忽略 */ }
      }
    }
  } catch { /* 忽略 */ }
}

async function downloadUpdate(url, onProgress) {
  const dest = updatePackagePath();
  const res = await httpGet(url, 0, true);
  const headerLength = Number(res.headers['content-length'] || 0);
  let received = 0;
  let lastReport = 0;

  // 流式写盘：不在内存里攒完整包，避免大更新包时内存翻倍。
  const { Transform } = require('stream');
  const progress = new Transform({
    transform(chunk, _enc, cb) {
      received += chunk.length;
      const now = Date.now();
      // 节流：避免每个数据块都发 IPC，拖慢下载。
      if (onProgress && now - lastReport > 120) {
        lastReport = now;
        if (headerLength > 0) {
          onProgress({ percent: Math.min(99, Math.round((received / headerLength) * 100)), bytes: received });
        } else {
          // GitHub 下载常是 chunked，没有 content-length：显示已下载字节数。
          onProgress({ percent: 0, bytes: received });
        }
      }
      cb(null, chunk);
    },
  });
  await pipelineAsync(res, progress, fs.createWriteStream(dest));
  if (onProgress) onProgress({ percent: 100, bytes: received });
  return dest;
}

async function applyUpdate(zipPath, onExtractProgress) {
  const exeDir = path.dirname(app.getPath('exe'));
  const parentDir = path.dirname(exeDir);
  const info = await inspectUpdate(zipPath);
  if (!info.canUpdate) throw new Error('更新包版本不比当前版本新');

  // 版本号来自包内 manifest，必须是纯数字点分格式，防止路径遍历。
  if (!/^\d+(\.\d+)*$/.test(info.newVersion)) throw new Error('更新包版本号非法');

  // 增量模式：只替换 app.asar，运行时文件不变。
  if (info.mode === 'asar') {
    const staging = path.join(parentDir, '_asar-staging');
    if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, force: true });
    fs.mkdirSync(staging, { recursive: true });
    try {
      await extractZip(zipPath, staging, (entry) => {
        if (onExtractProgress) onExtractProgress(entry.fileName);
      });
      // 更新包内 asar 位于 resources/app.asar（打包脚本保留了相对目录结构）。
      const newAsar = path.join(staging, 'resources', 'app.asar');
      if (!fs.existsSync(newAsar)) throw new Error('更新包缺少 resources/app.asar');

      const resourcesDir = path.join(exeDir, 'resources');
      const targetAsar = path.join(resourcesDir, 'app.asar');
      const pendingAsar = path.join(resourcesDir, 'app.asar.pending');
      if (!fs.existsSync(targetAsar)) throw new Error('当前应用缺少 app.asar，无法增量更新');
      // 先放到同目录的 pending 文件，由 helper 进程在退出后原子替换。
      fs.copyFileSync(newAsar, pendingAsar);

      const token = crypto.randomBytes(16).toString('hex');
      applyHolder.current = {
        token, mode: 'asar', version: info.newVersion,
        newExe: app.getPath('exe'), pendingAsar, targetAsar,
      };
      // 渲染层只拿到 token + 展示用字段；真实路径留在主进程。
      return { mode: 'asar', version: info.newVersion, token };
    } finally {
      // 无论成功失败都清掉暂存目录：
      // 残留的 app.asar 会被 Electron 扫描到，导致 "Invalid package" 错误。
      if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, force: true });
    }
  }

  // 全量模式：解压完整应用到平级目录，启动新版本后清理旧目录。
  const staging = path.join(parentDir, '_update-staging');
  if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(staging, { recursive: true });

  await extractZip(zipPath, staging, (entry) => {
    if (onExtractProgress) onExtractProgress(entry.fileName);
  });

  // 把当前数据目录复制进新版本，保证学习记录不丢。
  const currentData = path.join(exeDir, 'data');
  if (fs.existsSync(currentData)) copyDir(currentData, path.join(staging, 'data'));

  const newExe = path.join(staging, path.basename(app.getPath('exe')));
  if (!fs.existsSync(newExe)) throw new Error('更新包缺少主程序');

  // 版本号来自包内 manifest，必须是纯数字点分格式，防止路径遍历。
  if (!/^\d+(\.\d+)*$/.test(info.newVersion)) throw new Error('更新包版本号非法');
  const finalDir = path.join(parentDir, `拾词-v${info.newVersion}`);
  if (path.dirname(finalDir) !== parentDir) throw new Error('更新目标路径非法');
  if (fs.existsSync(finalDir)) fs.rmSync(finalDir, { recursive: true, force: true });
  fs.renameSync(staging, finalDir);

  const token = crypto.randomBytes(16).toString('hex');
  applyHolder.current = {
    token, mode: 'full', version: info.newVersion,
    newExe: path.join(finalDir, path.basename(newExe)), oldDir: exeDir,
  };
  return { mode: 'full', version: info.newVersion, token };
}

// 生成独立 helper（PowerShell）：等主进程退出 → 替换 app.asar → 重启程序。
// 不用 Electron-as-node：它会拦截对 app.asar 路径的 fs 操作，PowerShell 无此问题。
function writeAsarHelper(exePath, pendingAsar, targetAsar, oldPid) {
  const script = path.join(os.tmpdir(), `shici-asar-helper-${Date.now()}.ps1`);
  // 路径用 Base64 传递，脚本本身保持纯 ASCII：
  // PowerShell 5.1 用 -File 执行含中文的 UTF-8 脚本会乱码，加 BOM 又会把 BOM 当命令。
  const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
  const code = [
    '$enc = [System.Text.Encoding]::UTF8',
    `$exe = $enc.GetString([Convert]::FromBase64String('${b64(exePath)}'))`,
    `$pending = $enc.GetString([Convert]::FromBase64String('${b64(pendingAsar)}'))`,
    `$target = $enc.GetString([Convert]::FromBase64String('${b64(targetAsar)}'))`,
    `$backup = $target + '.bak'`,
    `$shiciPid = ${Number(oldPid)}`,
    'for ($i = 0; $i -lt 100; $i++) {',
    '  $proc = Get-Process -Id $shiciPid -ErrorAction SilentlyContinue',
    '  if (-not $proc) { break }',
    '  Start-Sleep -Milliseconds 100',
    '}',
    'try {',
    '  if (Test-Path $target) { Copy-Item -Force $target $backup }',
    '  Copy-Item -Force $pending $target',
    '  Remove-Item -Force $pending -ErrorAction SilentlyContinue',
    '  Remove-Item -Force $backup -ErrorAction SilentlyContinue',
    '} catch {',
    '  if (Test-Path $backup) { Copy-Item -Force $backup $target }',
    '  exit 1',
    '}',
    'Start-Process -FilePath $exe',
    'Remove-Item -Force $MyInvocation.MyCommand.Path -ErrorAction SilentlyContinue',
  ].join('\r\n');
  fs.writeFileSync(script, code, 'ascii');
  return script;
}

// 新版本启动后调用：删掉旧版本目录，并把快捷方式指向自己。
function cleanupOldVersion(oldDir) {
  try {
    const currentDir = path.dirname(app.getPath('exe'));
    const resolved = path.resolve(oldDir);
    const parent = path.dirname(currentDir);

    // 快捷方式必须先更新（不受目录删除是否成功影响），否则安装包用户点快捷方式仍进旧版。
    const exe = app.getPath('exe');
    const appName = '拾词';
    const desktop = app.getPath('desktop');
    const programs = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
    for (const lnk of [path.join(desktop, `${appName}.lnk`), path.join(programs, appName, `${appName}.lnk`)]) {
      if (fs.existsSync(lnk)) {
        try { shell.writeShortcutLink(lnk, 'update', { target: exe, icon: exe, iconIndex: 0 }); } catch { /* 忽略快捷方式更新失败 */ }
      }
    }

    if (!resolved || resolved === currentDir) return false;
    // 只允许删除与当前版本平级、且是已知旧版本目录名，避免误删其他数据。
    // 兼容安装版目录 ShiciNotebook 和绿色版 拾词 / 拾词-v数字.数字.数字。
    if (path.dirname(resolved) !== parent) return false;
    if (!/^(拾词(?:-v\d+(?:\.\d+)*)?|ShiciNotebook)$/.test(path.basename(resolved))) return false;
    if (fs.existsSync(resolved)) fs.rmSync(resolved, { recursive: true, force: true });
    return true;
  } catch (error) {
    console.error('清理旧版本失败', error);
    return false;
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  let mainWindow = null;

  function registerLocalProtocol() {
    const root = path.resolve(__dirname, '..', 'dist');
    protocol.registerFileProtocol(SCHEME, (request, callback) => {
      const raw = request.url.slice(ROOT_URL.length).split('?')[0];
      let decoded;
      try { decoded = decodeURIComponent(raw); } catch { decoded = raw; }
      let filePath = path.resolve(root, decoded || 'index.html');
      if (filePath !== root && !filePath.startsWith(root + path.sep)) filePath = path.join(root, 'index.html');
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(root, 'index.html');
      }
      callback({ path: filePath });
    });
  }

  function createWindow() {
    mainWindow = new BrowserWindow({
      width: 1180,
      height: 820,
      minWidth: 820,
      minHeight: 600,
      title: '拾词',
      backgroundColor: '#f7f6f2',
      autoHideMenuBar: true,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        devTools: false,
        backgroundThrottling: false,
        spellcheck: false,
        preload: path.join(__dirname, 'preload.cjs'),
      },
    });

    Menu.setApplicationMenu(null);
    mainWindow.loadURL(`${ROOT_URL}index.html`);

    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('http://') || url.startsWith('https://')) void shell.openExternal(url);
      return { action: 'deny' };
    });

    mainWindow.on('closed', () => { mainWindow = null; });
  }

  ipcMain.handle('app-version', () => require('../package.json').version);

  ipcMain.handle('check-update', async () => {
    try { return await checkGithubUpdate(); }
    catch (error) { return { ok: false, error: String(error.message || error) }; }
  });

  ipcMain.handle('download-update', async (_event, downloadUrl) => {
    // 已有下载在进行：复用同一个 Promise，绝不重复下载。
    if (downloadInFlight) return downloadInFlight;

    const sendProgress = (progress) => {
      // 发给主窗口而非 event.sender：页面切换导致窗口重建时 sender 可能已失效。
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('download-progress', progress);
    };

    downloadInFlight = (async () => {
      let zipPath = null;
      try {
        zipPath = await downloadUpdate(downloadUrl, sendProgress);
        sendProgress({ percent: 100, stage: 'extracting' });
        return { ok: true, data: await applyUpdate(zipPath, (fileName) => {
          sendProgress({ percent: 100, stage: 'extracting', fileName });
        }) };
      } catch (error) {
        return { ok: false, error: String(error.message || error) };
      } finally {
        if (zipPath) { try { fs.unlinkSync(zipPath); } catch { /* 忽略 */ } }
        downloadInFlight = null;
      }
    })();
    return downloadInFlight;
  });

  ipcMain.handle('launch-version', async (_event, result) => {
    const { spawn } = require('child_process');
    // 只认主进程签发的 token；渲染层传来的路径一律忽略。
    const apply = consumeApplyToken(result, applyHolder);
    if (!apply) return { ok: false, error: '更新会话无效，请重新检查更新' };

    try {
      if (apply.mode === 'asar') {
        // 增量模式：路径全部来自主进程保存的可信结果。
        if (!fs.existsSync(apply.pendingAsar)) return { ok: false, error: '新版本文件不存在' };
        const helper = writeAsarHelper(apply.newExe, apply.pendingAsar, apply.targetAsar, process.pid);
        const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', helper], {
          detached: true, stdio: 'ignore', windowsHide: true,
        });
        child.on('error', () => { /* 启动失败不退出当前程序 */ });
        child.unref();
        app.exit(0);
        return { ok: true };
      }
      // 全量模式：启动主进程推导出的新目录里的 exe。
      if (!fs.existsSync(apply.newExe)) return { ok: false, error: '新版本程序不存在' };
      const args = apply.oldDir ? [`--cleanup-old=${apply.oldDir}`] : [];
      const child = spawn(apply.newExe, args, { detached: true, stdio: 'ignore' });
      child.on('error', () => { /* 启动失败不退出当前程序 */ });
      child.unref();
      app.exit(0);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: String(error.message || error) };
    }
  });

  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.on('ready', () => {
    registerLocalProtocol();
    createWindow();
    // 清掉上次更新中断残留的下载包（更新成功时已在 finally 里删除）。
    cleanStaleUpdates();
    const cleanupArg = process.argv.find((arg) => arg.startsWith('--cleanup-old='));
    if (cleanupArg) {
      const oldDir = cleanupArg.slice('--cleanup-old='.length);
      // 等新窗口起来后再删，避免旧进程文件尚未释放。
      setTimeout(() => cleanupOldVersion(oldDir), 1500);
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });

  process.on('uncaughtException', (error) => {
    void dialog.showErrorBox('拾词遇到一个问题', String(error && error.message ? error.message : error));
  });
}
