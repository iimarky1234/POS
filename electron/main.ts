import { app, BrowserWindow, dialog, shell } from 'electron';
import path from 'node:path';
import type { startPosServer as StartPosServerType } from '../server/index.ts';
import { resolveElectronDataDir } from './dataDir.ts';

process.env.POS_ELECTRON = '1';

let mainWindow: BrowserWindow | null = null;
let stopServer: (() => Promise<void>) | null = null;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

async function createAppWindow() {
  let documentsPath: string | undefined;
  try {
    documentsPath = app.getPath('documents');
  } catch {
    documentsPath = undefined;
  }

  const dataDir = resolveElectronDataDir({
    env: process.env,
    isPackaged: app.isPackaged,
    exePath: app.getPath('exe'),
    cwd: process.cwd(),
    documentsPath,
    userDataPath: app.getPath('userData'),
  });
  const distDir = path.resolve(__dirname, '..', 'dist');
  const renderScriptPath = app.isPackaged
    ? path.join(process.resourcesPath, 'render_k58.py')
    : path.resolve(__dirname, '..', 'server', 'render_k58.py');

  process.env.POS_DATA_DIR = dataDir;
  process.env.POS_RENDER_SCRIPT_PATH = renderScriptPath;

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { startPosServer } = require('./server.cjs') as {
    startPosServer: typeof StartPosServerType;
  };

  const srv = await startPosServer({
    port: 0,
    host: '127.0.0.1',
    distDir,
    dataDir,
    serveStatic: true,
  });
  stopServer = srv.close;

  mainWindow = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    title: 'Tạp Hóa POS - Quản Lý Bán Hàng & Kho',
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(`http://127.0.0.1:${srv.port}`);
}

app.whenReady().then(() => {
  createAppWindow().catch((err) => {
    dialog.showErrorBox(
      'Lỗi khởi động Tạp Hóa POS',
      err instanceof Error ? err.message : String(err)
    );
    app.quit();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createAppWindow().catch(() => app.quit());
  }
});

app.on('before-quit', async () => {
  if (stopServer) {
    const closeFn = stopServer;
    stopServer = null;
    try {
      await closeFn();
    } catch {
      // Ignore shutdown error
    }
  }
});
