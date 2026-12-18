import fs from 'node:fs';
import path from 'node:path';
import { loadEnvFile } from './env.ts';
import { startPosServer } from './index.ts';

function readPackageVersion(): string {
  try {
    const pkgPath = path.resolve(process.cwd(), 'package.json');
    const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: unknown };
    if (typeof parsed.version === 'string' && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {
    // Fallback if package.json cannot be read
  }
  return '1.1.0';
}

loadEnvFile();

const port = Number(process.env.PORT) || 3001;
const host = process.env.HOST || '0.0.0.0';
const version = readPackageVersion();

startPosServer({ port, host, version })
  .then((srv) => {
    console.log(`[Tạp Hóa POS] Server đang chạy tại http://${host}:${srv.port}`);

    let shuttingDown = false;
    const shutdown = (signal: string) => {
      if (shuttingDown) return;
      shuttingDown = true;
      console.log(`[Tạp Hóa POS] Nhận tín hiệu ${signal}, đang tắt server...`);
      srv
        .close()
        .then(() => {
          process.exit(0);
        })
        .catch((err) => {
          console.error('[Tạp Hóa POS] Lỗi khi tắt server:', err);
          process.exit(1);
        });
    };

    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
  })
  .catch((err) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[Tạp Hóa POS] Không thể khởi động server: ${message}`);
    process.exit(1);
  });
