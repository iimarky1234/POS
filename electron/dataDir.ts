import fs from 'node:fs';
import path from 'node:path';

export interface ResolveDataDirOptions {
  env: NodeJS.ProcessEnv;
  isPackaged: boolean;
  exePath: string;
  cwd: string;
  documentsPath?: string;
  userDataPath: string;
  canWrite?: (dir: string) => boolean;
}

function ensureWritableDir(dir: string): boolean {
  const probe = path.join(dir, `.pos-write-test-${process.pid}-${Date.now()}`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(probe, '');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves the external data/ directory for desktop and dev builds, returning
 * the first writable candidate so AppImage and Windows .exe store CSVs outside
 * the bundled executable.
 */
export function resolveElectronDataDir(opts: ResolveDataDirOptions): string {
  const candidates: string[] = [];
  const pushUnique = (dir: string | undefined) => {
    if (!dir) return;
    if (!candidates.includes(dir)) {
      candidates.push(dir);
    }
  };

  const override = opts.env.POS_DATA_DIR?.trim();
  if (override) {
    pushUnique(path.resolve(override));
  }

  const appImagePath = opts.env.APPIMAGE?.trim();
  const portableDir = opts.env.PORTABLE_EXECUTABLE_DIR?.trim();
  if (appImagePath) {
    pushUnique(path.join(path.dirname(appImagePath), 'data'));
  } else if (portableDir) {
    pushUnique(path.join(portableDir, 'data'));
  } else if (opts.isPackaged) {
    pushUnique(path.join(path.dirname(opts.exePath), 'data'));
  } else {
    pushUnique(path.resolve(opts.cwd, 'data'));
  }

  const docs = opts.documentsPath?.trim();
  if (docs) {
    pushUnique(path.join(docs, 'TapHoaPOS', 'data'));
  }

  const userDataDir = path.join(opts.userDataPath, 'data');
  pushUnique(userDataDir);

  const checkWritable = opts.canWrite ?? ensureWritableDir;
  for (const candidate of candidates) {
    if (checkWritable(candidate)) {
      return candidate;
    }
  }

  return candidates[candidates.length - 1] ?? userDataDir;
}
