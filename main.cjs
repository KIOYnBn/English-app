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
      let pending = 0;
      let finished = false;
      const done = () => {
        if (finished && pending === 0) { finished = false; resolve(); }
      };
      zipFile.readEntry();
      zipFile.on('entry', (entry) => {
        const target = path.resolve(destRoot, entry.fileName);
        if (!target.startsWith(path.resolve(destRoot))) return reject(new Error('非法路径'));
        pending++;
        if (/\/$/.test(entry.fileName)) {
          fs.mkdir(target, { recursive: true }, (e) => {
            if (e) return reject(e);
            pending--; zipFile.readEntry(); done();
          });
          return;
        }
        zipFile.openReadStream(entry, (e, stream) => {
          if (e) return reject(e);
          fs.mkdir(path.dirname(target), { recursive: true }, (mkErr) => {
            if (mkErr) return reject(mkErr);
            pipelineAsync(stream, fs.createWriteStream(target))
              .then(() => { onEntry && onEntry(entry); pending--; zipFile.readEntry(); done(); })
              .catch(reject);
          });
        });
      });
      zipFile.on('end', () => { finished = true; done(); });
      zipFile.on('error', reject);
    });
  });
}

// 只读 manifest.json，不解压其他文件。
function readManifest(zipPath) {
  return new Promise((resolve, reject) => {
    openZip(zipPath, { lazyEntries: true }, (err, zipFile) => {
      if (err) return reject(err);
      let found = false;
      zipFile.readEntry();
      zipFile.on('entry', (entry) => {
        if (entry.fileName !== 'manifest.json') { zipFile.readEntry(); return; }
        found = true;
        zipFile.openReadStream(entry, (e, stream) => {
          if (e) return reject(e);
          let data = '';
          stream.on('data', (chunk) => { data += chunk; });
          stream.on('end', () => { zipFile.close(); try { resolve(JSON.parse(data)); } catch (parseErr) { reject(parseErr); } });
          stream.on('error', reject);
        });
      });
      zipFile.on('end', () => { if (!found) { zipFile.close(); reject(new Error('更新包缺少 manifest.json')); } });
      zipFile.on('error', reject);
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
  const asset = (release.assets || []).find((a) => a.name.toLowerCase().endsWith(UPDATE_SOURCE.assetSuffix));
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

async function downloadUpdate(url, onProgress) {
  const dest = path.join(os.tmpdir(), `shici-update-${Date.now()}.zip`);
  const res = await httpGet(url, 0, true);
  const headerLength = Number(res.headers['content-length'] || 0);
  let received = 0;
  let lastReport = 0;
  const chunks = [];
  for await (const chunk of res) {
    chunks.push(chunk);
    received += chunk.length;
    const now = Date.now();
    // 节流：避免每个数据块都发 IPC，拖慢下载。
    if (onProgress && now - lastReport > 120) {
      lastReport = now;
      if (headerLength > 0) {
        onProgress({ percent: Math.min(99, Math.round((received / headerLength) * 100)) });
      } else {
        // GitHub 下载常是 chunked，没有 content-length：显示已下载字节数。
        onProgress({ percent: 0, bytes: received });
      }
    }
  }
  if (onProgress) onProgress({ percent: 100, bytes: received });
  fs.writeFileSync(dest, Buffer.concat(chunks));
  return dest;
}

async function applyUpdate(zipPath, onExtractProgress) {
  const exeDir = path.dirname(app.getPath('exe'));
  const parentDir = path.dirname(exeDir);
  const info = await inspectUpdate(zipPath);
  if (!info.canUpdate) throw new Error('更新包版本不比当前版本新');

  // 暂存目录放在父目录，保证与旧版本平级，便于新版本启动后清理旧目录。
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

  const finalDir = path.join(parentDir, `拾词-v${info.newVersion}`);
  if (fs.existsSync(finalDir)) fs.rmSync(finalDir, { recursive: true, force: true });
  fs.renameSync(staging, finalDir);

  return {
    finalDir,
    newExe: path.join(finalDir, path.basename(newExe)),
    version: info.newVersion,
    oldDir: exeDir,
  };
}

// 新版本启动后调用：删掉旧版本目录，并把快捷方式指向自己。
function cleanupOldVersion(oldDir) {
  try {
    const currentDir = path.dirname(app.getPath('exe'));
    const resolved = path.resolve(oldDir);
    const parent = path.dirname(currentDir);
    if (!resolved || resolved === currentDir) return false;
    // 只允许删除与当前版本平级、且同名的旧版本目录，避免误删其他数据。
    if (path.dirname(resolved) !== parent) return false;
    if (!/^拾词(-v[\d.]+)?$/.test(path.basename(resolved))) return false;
    if (fs.existsSync(resolved)) fs.rmSync(resolved, { recursive: true, force: true });

    const exe = app.getPath('exe');
    const appName = '拾词';
    const desktop = app.getPath('desktop');
    const programs = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
    for (const lnk of [path.join(desktop, `${appName}.lnk`), path.join(programs, appName, `${appName}.lnk`)]) {
      if (fs.existsSync(lnk)) {
        try { shell.writeShortcutLink(lnk, 'update', { target: exe, icon: exe, iconIndex: 0 }); } catch { /* 忽略快捷方式更新失败 */ }
      }
    }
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
    const root = path.join(__dirname, '..', 'dist');
    protocol.registerFileProtocol(SCHEME, (request, callback) => {
      const raw = request.url.slice(ROOT_URL.length).split('?')[0];
      let decoded;
      try { decoded = decodeURIComponent(raw); } catch { decoded = raw; }
      let filePath = path.resolve(root, decoded || 'index.html');
      if (!filePath.startsWith(root)) filePath = path.join(root, 'index.html');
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

  ipcMain.handle('download-update', async (event, downloadUrl) => {
    try {
      const zipPath = await downloadUpdate(downloadUrl, (progress) => {
        event.sender.send('download-progress', progress);
      });
      event.sender.send('download-progress', { percent: 100, stage: 'extracting' });
      const result = await applyUpdate(zipPath, (fileName) => {
        event.sender.send('download-progress', { percent: 100, stage: 'extracting', fileName });
      });
      try { fs.unlinkSync(zipPath); } catch { /* 临时文件删不掉不影响更新 */ }
      return { ok: true, data: result };
    } catch (error) {
      return { ok: false, error: String(error.message || error) };
    }
  });

  ipcMain.handle('launch-version', async (_event, newExe, oldDir) => {
    const { spawn } = require('child_process');
    const args = oldDir ? [`--cleanup-old=${oldDir}`] : [];
    spawn(newExe, args, { detached: true, stdio: 'ignore' }).unref();
    app.exit(0);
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
