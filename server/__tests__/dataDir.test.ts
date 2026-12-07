import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveElectronDataDir } from '../../electron/dataDir.ts';

describe('resolveElectronDataDir', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('prefers POS_DATA_DIR override when writable', () => {
    const customDir = path.resolve('/custom/pos-data');
    const result = resolveElectronDataDir({
      env: {
        POS_DATA_DIR: customDir,
        APPIMAGE: '/home/shop/Apps/Tap.Hoa.POS.AppImage',
      },
      isPackaged: true,
      exePath: '/tmp/.mount_TapHoa/tap-hoa-pos',
      cwd: '/tmp/.mount_TapHoa',
      documentsPath: '/home/shop/Documents',
      userDataPath: '/home/shop/.config/tap-hoa-pos',
      canWrite: () => true,
    });

    expect(result).toBe(customDir);
  });

  it('uses external data/ folder beside Linux .AppImage instead of /tmp/.mount_* or userData', () => {
    const result = resolveElectronDataDir({
      env: {
        APPIMAGE: '/home/shop/Desktop/Tap.Hoa.POS-1.0.0.AppImage',
      },
      isPackaged: true,
      exePath: '/tmp/.mount_TapHoaXYZ/tap-hoa-pos',
      cwd: '/tmp/.mount_TapHoaXYZ',
      documentsPath: '/home/shop/Documents',
      userDataPath: '/home/shop/.config/tap-hoa-pos',
      canWrite: () => true,
    });

    expect(result).toBe(path.join('/home/shop/Desktop', 'data'));
  });

  it('uses external data/ folder beside Windows portable .exe via PORTABLE_EXECUTABLE_DIR', () => {
    const result = resolveElectronDataDir({
      env: {
        PORTABLE_EXECUTABLE_DIR: '/portable/TapHoaPOS',
      },
      isPackaged: true,
      exePath: '/tmp/unpacked/Tap Hoa POS.exe',
      cwd: '/tmp/unpacked',
      documentsPath: '/home/shop/Documents',
      userDataPath: '/home/shop/AppData/Roaming/tap-hoa-pos',
      canWrite: () => true,
    });

    expect(result).toBe(path.join('/portable/TapHoaPOS', 'data'));
  });

  it('uses external data/ folder beside packaged .exe / tar.gz binary', () => {
    const result = resolveElectronDataDir({
      env: {},
      isPackaged: true,
      exePath: '/opt/portable/TapHoaPOS/Tap Hoa POS.exe',
      cwd: '/home/shop',
      documentsPath: '/home/shop/Documents',
      userDataPath: '/home/shop/.config/tap-hoa-pos',
      canWrite: () => true,
    });

    expect(result).toBe(path.join('/opt/portable/TapHoaPOS', 'data'));
  });

  it('falls back to Documents/TapHoaPOS/data when exe folder is read-only, then userData/data if Documents is unwritable', () => {
    const docsFallback = resolveElectronDataDir({
      env: {},
      isPackaged: true,
      exePath: '/Program Files/TapHoaPOS/Tap Hoa POS.exe',
      cwd: '/Program Files/TapHoaPOS',
      documentsPath: '/Users/Shop/Documents',
      userDataPath: '/Users/Shop/AppData/Roaming/tap-hoa-pos',
      canWrite: (dir) => dir === path.join('/Users/Shop/Documents', 'TapHoaPOS', 'data'),
    });
    expect(docsFallback).toBe(path.join('/Users/Shop/Documents', 'TapHoaPOS', 'data'));

    const userDataFallback = resolveElectronDataDir({
      env: {},
      isPackaged: true,
      exePath: '/Program Files/TapHoaPOS/Tap Hoa POS.exe',
      cwd: '/Program Files/TapHoaPOS',
      documentsPath: '/Users/Shop/Documents',
      userDataPath: '/Users/Shop/AppData/Roaming/tap-hoa-pos',
      canWrite: (dir) => dir === path.join('/Users/Shop/AppData/Roaming/tap-hoa-pos', 'data'),
    });
    expect(userDataFallback).toBe(path.join('/Users/Shop/AppData/Roaming/tap-hoa-pos', 'data'));
  });

  it('uses <cwd>/data in development mode (isPackaged: false)', () => {
    const result = resolveElectronDataDir({
      env: {},
      isPackaged: false,
      exePath: '/repo/node_modules/electron/dist/electron',
      cwd: '/repo',
      documentsPath: '/home/shop/Documents',
      userDataPath: '/home/shop/.config/Electron',
      canWrite: () => true,
    });

    expect(result).toBe(path.join(path.resolve('/repo'), 'data'));
  });

  it('creates real data/ folder on disk and leaves no temporary probe files behind', () => {
    const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-datadir-test-'));
    tempDirs.push(sandbox);

    const fakeAppImage = path.join(sandbox, 'Tap.Hoa.POS.AppImage');
    const resolved = resolveElectronDataDir({
      env: { APPIMAGE: fakeAppImage },
      isPackaged: true,
      exePath: '/tmp/.mount_fake/tap-hoa-pos',
      cwd: sandbox,
      documentsPath: path.join(sandbox, 'Documents'),
      userDataPath: path.join(sandbox, 'userData'),
    });

    const expected = path.join(sandbox, 'data');
    expect(resolved).toBe(expected);
    expect(fs.existsSync(expected)).toBe(true);
    expect(fs.statSync(expected).isDirectory()).toBe(true);
    expect(fs.readdirSync(expected)).toEqual([]);
  });
});
