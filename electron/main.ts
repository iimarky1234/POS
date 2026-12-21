import { app, BrowserWindow, dialog, shell } from 'electron';
import path from 'node:path';

let mainWindow: BrowserWindow | null = null;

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
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    title: 'Tạp Hóa POS - Quản Lý Bán Hàng & Kho',
    icon: path.resolve(__dirname, '..', 'dist', 'icon.png'),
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

  const devServerUrl = process.env.VITE_DEV_SERVER_URL?.trim();
  if (devServerUrl) {
    await mainWindow.loadURL(devServerUrl);
  } else {
    await mainWindow.loadFile(path.resolve(__dirname, '..', 'dist', 'index.html'));
  }
}

app.whenReady().then(() => {
  if (!gotLock) return;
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
  if (gotLock && BrowserWindow.getAllWindows().length === 0) {
    createAppWindow().catch(() => app.quit());
  }
});
