'use strict';
/**
 * Codex Mate 桌面壳主进程。
 * 职责：spawn `codexmate run --no-browser` 后端 -> 解析 stdout 中的 Web UI 地址
 * -> BrowserWindow 顶层加载；退出时终止后端进程树；单实例锁。
 * 桌面安装类型通过子进程环境传给后端，源码启动不进入桌面更新渠道。
 */
const { app, BrowserWindow, dialog, shell, ipcMain } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const http = require('http');
const https = require('https');
const { pipeline } = require('stream/promises');

const APP_TITLE = 'Codex Mate';
const START_TIMEOUT_MS = 30000;
const READY_TIMEOUT_MS = 30000;
const BACKEND_URL_LINE_RE = /(?:已打开|待访问):\s*(https?:\/\/[^\s\u001b]+)/;

let backendChild = null;
let mainWindow = null;
let shuttingDown = false;
let backendOrigin = null;
let updateDownloadInProgress = false;

function resolveBackendEntry() {
    // codexmate 的 exports 未暴露 ./cli.js，只能经由 "." 主入口解析
    let entry = require.resolve('codexmate');
    if (!entry.endsWith(`${path.sep}cli.js`)) {
        const candidate = path.join(path.dirname(entry), 'cli.js');
        if (fs.existsSync(candidate)) entry = candidate;
    }
    // ELECTRON_RUN_AS_NODE 下 Node 无 asar 补丁，改指 electron-builder 解包目录
    const asarSeg = `${path.sep}app.asar${path.sep}`;
    const unpackedSeg = `${path.sep}app.asar.unpacked${path.sep}`;
    return entry.split(asarSeg).join(unpackedSeg);
}

function startBackend() {
    return new Promise((resolve, reject) => {
        const entry = resolveBackendEntry();
        const cwd = path.dirname(entry);
        const child = spawn(process.execPath, [entry, 'run', '--no-browser'], {
            cwd,
            env: Object.assign({}, process.env, {
                CODEXMATE_NO_BROWSER: '1',
                ELECTRON_RUN_AS_NODE: '1',
                CODEXMATE_DESKTOP_PACKAGE: app.isPackaged ? `${process.platform}-${process.arch}` : ''
            }),
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true
        });
        backendChild = child;
        let stdoutBuf = '';
        let stderrTail = '';
        let settled = false;
        const finish = (err, url) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (err) reject(err);
            else resolve({ child, url });
        };
        const timer = setTimeout(() => {
            finish(new Error(`后端启动超时（${START_TIMEOUT_MS / 1000}s）\n${stderrTail}`));
        }, START_TIMEOUT_MS);
        child.stdout.setEncoding('utf8');
        child.stderr.setEncoding('utf8');
        child.stdout.on('data', (chunk) => {
            if (settled) return;
            // Pipe chunks can split UTF-8 and URLs; only complete lines are announcements.
            const lines = (stdoutBuf + chunk).split('\n');
            stdoutBuf = lines.pop().slice(-4096);
            for (const line of lines) {
                const match = line.match(BACKEND_URL_LINE_RE);
                if (match) { finish(null, match[1]); break; }
            }
        });
        child.stderr.on('data', (chunk) => {
            stderrTail = (stderrTail + chunk.toString('utf8')).slice(-2000);
        });
        child.on('error', (err) => finish(err));
        child.on('exit', (code) => {
            backendChild = null;
            if (!settled) finish(new Error(`后端进程提前退出 (code ${code})\n${stderrTail}`));
        });
    });
}

function waitForReady(url, timeoutMs) {
    return new Promise((resolve, reject) => {
        const startedAt = Date.now();
        const attempt = () => {
            const req = http.get(url, (res) => {
                res.resume();
                if (res.statusCode && res.statusCode < 500) resolve();
                else retry();
            });
            req.on('error', retry);
            req.setTimeout(2000, () => { req.destroy(); retry(); });
        };
        const retry = () => {
            if (Date.now() - startedAt >= timeoutMs) {
                reject(new Error(`Web UI 就绪超时: ${url}`));
                return;
            }
            setTimeout(attempt, 300);
        };
        attempt();
    });
}

function killBackend() {
    const child = backendChild;
    backendChild = null;
    if (!child || child.killed || child.pid == null) return;
    if (process.platform === 'win32') {
        spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
            stdio: 'ignore',
            windowsHide: true
        });
    } else {
        try { child.kill('SIGTERM'); } catch (e) { /* 子进程可能已退出 */ }
    }
}

function showErrorPage(win, message) {
    if (!win || win.isDestroyed()) return;
    backendOrigin = null;
    win.loadFile(path.join(__dirname, 'error.html'), {
        query: { message: String(message || '未知错误').slice(0, 4000) }
    });
}

function attachBackendExitWatch(child) {
    child.on('exit', (code) => {
        backendChild = null;
        if (!shuttingDown) showErrorPage(mainWindow, `后端进程已退出 (code ${code})`);
    });
}

function boot() {
    startBackend().then(({ child, url }) => {
        backendChild = child;
        attachBackendExitWatch(child);
        return waitForReady(url, READY_TIMEOUT_MS).then(() => {
            if (mainWindow && !mainWindow.isDestroyed()) {
                backendOrigin = new URL(url).origin;
                mainWindow.loadURL(url);
            }
        });
    }).catch((err) => showErrorPage(mainWindow, err && err.message ? err.message : String(err)));
}

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1280,
        height: 800,
        minWidth: 960,
        minHeight: 600,
        title: APP_TITLE,
        icon: path.join(__dirname, 'build', 'icon.png'),
        show: false,
        autoHideMenuBar: true,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false
        }
    });
    mainWindow.once('ready-to-show', () => mainWindow.show());
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
        if (/^https?:\/\//.test(url)) shell.openExternal(url);
        return { action: 'deny' };
    });
    mainWindow.on('closed', () => { mainWindow = null; });
    return mainWindow;
}

function openUpdateDownload(url, allowRedirect) {
    return new Promise((resolve, reject) => {
        const req = https.get(url, { headers: { 'User-Agent': 'CodexMate' } }, res => {
            if (allowRedirect && [301, 302, 303, 307, 308].includes(res.statusCode)) {
                res.resume();
                let next;
                try { next = new URL(res.headers.location); } catch (error) { reject(error); return; }
                if (next.origin !== 'https://release-assets.githubusercontent.com' || next.username || next.password) {
                    reject(new Error('Unexpected update download redirect'));
                    return;
                }
                resolve(openUpdateDownload(next.href, false));
            } else if (res.statusCode === 200) {
                resolve(res);
            } else {
                res.resume();
                reject(new Error(`GitHub download returned ${res.statusCode}`));
            }
        });
        req.setTimeout(15000, () => req.destroy(new Error('Update download timed out')));
        req.on('error', reject);
    });
}

async function downloadUpdateToPath(asset, savePath) {
    const tempDir = await fs.promises.mkdtemp(path.join(path.dirname(savePath), '.codexmate-update-'));
    const stagedPath = path.join(tempDir, asset.name);
    try {
        const response = await openUpdateDownload(asset.url, true);
        await pipeline(response, async function* validateSize(source) {
            let bytes = 0;
            for await (const chunk of source) {
                bytes += chunk.length;
                if (bytes > asset.size) throw new Error('Update download exceeds expected size');
                yield chunk;
            }
            if (bytes !== asset.size) throw new Error('Incomplete update download');
        }, fs.createWriteStream(stagedPath, { flags: 'wx' }));
        await fs.promises.rename(stagedPath, savePath);
        return { status: 'completed' };
    } finally {
        await fs.promises.rm(tempDir, { recursive: true, force: true });
    }
}

ipcMain.handle('desktop-download-update', async (event, url) => {
    const win = mainWindow;
    const contents = win && !win.isDestroyed() ? win.webContents : null;
    const frame = event.senderFrame;
    if (!app.isPackaged || !backendOrigin || !contents || event.sender !== contents ||
        !frame?.url || frame !== contents.mainFrame || new URL(frame.url).origin !== backendOrigin ||
        typeof url !== 'string' || updateDownloadInProgress) return { status: 'failed' };

    updateDownloadInProgress = true;
    try {
        const { fetchDesktopRelease, selectDesktopAsset } = require('codexmate/desktop-release');
        const release = await fetchDesktopRelease();
        const asset = selectDesktopAsset(release, process);
        if (!asset || asset.url !== url) return { status: 'unavailable' };
        const { canceled, filePath } = await dialog.showSaveDialog(win, {
            defaultPath: asset.name
        });
        if (canceled || !filePath) return { status: 'cancelled' };
        if (contents.isDestroyed() || new URL(contents.getURL()).origin !== backendOrigin) return { status: 'failed' };
        return await downloadUpdateToPath(asset, filePath);
    } catch (error) {
        console.error('[Desktop update] Download failed:', error);
        return { status: 'failed' };
    } finally {
        updateDownloadInProgress = false;
    }
});

ipcMain.on('desktop-retry', () => {
    killBackend();
    if (mainWindow && !mainWindow.isDestroyed()) boot();
});

if (!app.requestSingleInstanceLock()) {
    app.quit();
} else {
    app.on('second-instance', () => {
        if (!mainWindow) return;
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
    });
    app.whenReady().then(() => {
        createWindow();
        boot();
    });
    app.on('window-all-closed', () => app.quit());
    app.on('before-quit', () => { shuttingDown = true; });
    app.on('will-quit', killBackend);
}
