import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import type { BulkUpdateProductsPatch, HealthResponse } from '../shared/types.ts';
import { lookupBarcode, testAiBarcodeLookup } from './barcodeLookup.ts';
import { isTokenValid, resolveAccessToken } from './env.ts';
import { broadcastSyncEvent, closeAllSseClients, registerSseClient } from './events.ts';
import {
  adjustProductStock,
  bulkCreateProducts,
  bulkDeleteProducts,
  bulkUpdateProducts,
  closeDb,
  createCustomer,
  createMapBlock,
  createOrder,
  createProduct,
  createProductPlacement,
  deleteCustomer,
  deleteMapBlock,
  deleteMapBlockImage,
  deleteProduct,
  deleteProductImage,
  deleteProductPlacement,
  ensureInitialized,
  exportCsvResource,
  getCustomerDebtTransactions,
  getCustomers,
  getDashboardSummary,
  getDataDir,
  getOrdersWithItems,
  getProductsWithDetails,
  getSettings,
  getStockLogs,
  getStoreMap,
  getUploadsDir,
  importProductsCsv,
  recordDebtPayment,
  resetDemoData,
  saveMapBlockImage,
  saveProductImage,
  seedSampleStoreMap,
  stockInProduct,
  updateCustomer,
  updateMapBlock,
  updateProduct,
  updateProductPlacement,
  updateSettings,
  updateStoreMapConfig,
  voidOrder,
} from './store.ts';

function readDefaultVersion(): string {
  try {
    const raw = fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8');
    const parsed = JSON.parse(raw) as { version?: unknown };
    if (typeof parsed.version === 'string' && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {
    // Fallback if package.json is unavailable
  }
  return '1.1.0';
}

function handleError(res: express.Response, err: unknown) {
  const message = err instanceof Error ? err.message : 'Lỗi máy chủ không xác định.';
  res.status(400).json({ error: message });
}

function extractBearerToken(req: express.Request): string {
  const authHeader = req.header('authorization');
  if (!authHeader) return '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

function getClientId(req: express.Request): string | undefined {
  const val = req.header('x-client-id');
  return val ? val : undefined;
}

export interface CreatePosAppOptions {
  accessToken: string;
  distDir?: string;
  serveStatic?: boolean;
  version?: string;
}

export function createPosApp(options: CreatePosAppOptions): express.Express {
  const app = express();
  const accessToken = options.accessToken;
  const version = options.version || readDefaultVersion();

  app.use(cors());
  app.use(express.json({ limit: '10mb' }));

  app.use('/api', (req, res, next) => {
    if (req.path === '/events') {
      next();
      return;
    }
    if (!(req.header('accept-encoding') || '').match(/\bgzip\b/i)) {
      next();
      return;
    }
    const origJson = res.json.bind(res);
    res.json = (body: unknown) => {
      if (res.headersSent || res.getHeader('content-encoding')) {
        return origJson(body);
      }
      const serialized = JSON.stringify(body);
      if (serialized === undefined || Buffer.byteLength(serialized, 'utf8') < 1024) {
        return origJson(body);
      }
      const compressed = zlib.gzipSync(Buffer.from(serialized, 'utf8'), { level: 6 });
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Length', String(compressed.length));
      return res.send(compressed);
    };
    next();
  });

  app.get('/uploads/:filename', (req, res) => {
    const filename = req.params.filename;
    if (!/^[a-zA-Z0-9._-]+$/.test(filename)) {
      res.status(400).end();
      return;
    }
    const uploadsDir = path.resolve(getUploadsDir());
    const fullPath = path.resolve(uploadsDir, filename);
    if (!fullPath.startsWith(uploadsDir + path.sep)) {
      res.status(400).end();
      return;
    }
    if (!fs.existsSync(fullPath)) {
      res.status(404).end();
      return;
    }
    try {
      if (!fs.statSync(fullPath).isFile()) {
        res.status(404).end();
        return;
      }
    } catch {
      res.status(404).end();
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(fullPath);
  });

  app.get('/api/health', (_req, res) => {
    const payload: HealthResponse = {
      ok: true,
      version,
      auth_required: true,
      time: new Date().toISOString(),
    };
    res.json(payload);
  });

  app.post('/api/auth/verify', (req, res) => {
    const bearer = extractBearerToken(req);
    const bodyToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const candidate = bearer || bodyToken;

    if (!isTokenValid(candidate, accessToken)) {
      res.status(401).json({ error: 'Mã truy cập không đúng.' });
      return;
    }
    res.json({ ok: true });
  });

  app.use('/api', (req, res, next) => {
    const token = extractBearerToken(req);
    if (!isTokenValid(token, accessToken)) {
      res.status(401).json({ error: 'Chưa xác thực hoặc mã truy cập không hợp lệ.' });
      return;
    }
    next();
  });

  app.get('/api/events', (req, res) => {
    registerSseClient(req, res);
  });

  app.get('/api/bootstrap', async (_req, res) => {
    try {
      const [products, customers, orders, settings, store_map] = await Promise.all([
        getProductsWithDetails(),
        getCustomers(),
        getOrdersWithItems(),
        getSettings(),
        getStoreMap(),
      ]);
      res.json({ products, customers, orders, settings, store_map, data_dir: getDataDir() });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/products', async (_req, res) => {
    try {
      res.json(await getProductsWithDetails());
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/products', async (req, res) => {
    try {
      const created = await createProduct(req.body);
      broadcastSyncEvent('products', getClientId(req));
      res.status(201).json(created);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/products/bulk-create', async (req, res) => {
    try {
      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      const result = await bulkCreateProducts(items);
      broadcastSyncEvent('products', getClientId(req));
      res.status(201).json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/barcode-lookup/:barcode', async (req, res) => {
    try {
      const settings = await getSettings();
      res.json(await lookupBarcode(req.params.barcode, settings));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/barcode-lookup/test-ai', async (req, res) => {
    try {
      res.json(await testAiBarcodeLookup(req.body || {}));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/products/import-csv', async (req, res) => {
    try {
      const csvContent = String(req.body?.csv_content || '');
      const mode = req.body?.mode === 'skip_existing' ? 'skip_existing' : 'upsert';
      const result = await importProductsCsv(csvContent, mode);
      broadcastSyncEvent('products', getClientId(req));
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.put('/api/products/:id', async (req, res) => {
    try {
      const updated = await updateProduct(req.params.id, req.body);
      broadcastSyncEvent('products', getClientId(req));
      res.json(updated);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.delete('/api/products/:id', async (req, res) => {
    try {
      await deleteProduct(req.params.id);
      broadcastSyncEvent('products', getClientId(req));
      res.json({ ok: true });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/products/bulk-delete', async (req, res) => {
    try {
      const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
      const result = await bulkDeleteProducts(ids);
      broadcastSyncEvent('products', getClientId(req));
      res.json({ ok: true, ...result });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/products/bulk-update', async (req, res) => {
    try {
      const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
      const patch: BulkUpdateProductsPatch = {};
      if (typeof req.body?.category === 'string') patch.category = req.body.category;
      if (typeof req.body?.is_quick_access === 'boolean') {
        patch.is_quick_access = req.body.is_quick_access;
      }
      if (req.body?.price_adjustment && typeof req.body.price_adjustment === 'object') {
        patch.price_adjustment = req.body.price_adjustment;
      }
      const result = await bulkUpdateProducts(ids, patch);
      broadcastSyncEvent('products', getClientId(req));
      res.json({ ok: true, ...result });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/products/:id/stock-in', async (req, res) => {
    try {
      const updated = await stockInProduct(req.params.id, req.body);
      broadcastSyncEvent('products', getClientId(req));
      res.json(updated);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/products/:id/adjust', async (req, res) => {
    try {
      const updated = await adjustProductStock(req.params.id, req.body);
      broadcastSyncEvent('products', getClientId(req));
      res.json(updated);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/products/:id/image', async (req, res) => {
    try {
      const updated = await saveProductImage(req.params.id, String(req.body?.data_url || ''));
      broadcastSyncEvent('products', getClientId(req));
      res.json(updated);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.delete('/api/products/:id/image', async (req, res) => {
    try {
      const updated = await deleteProductImage(req.params.id);
      broadcastSyncEvent('products', getClientId(req));
      res.json(updated);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/map', async (_req, res) => {
    try {
      res.json(await getStoreMap());
    } catch (err) {
      handleError(res, err);
    }
  });

  app.put('/api/map/config', async (req, res) => {
    try {
      const config = await updateStoreMapConfig(req.body || {});
      broadcastSyncEvent('map', getClientId(req));
      res.json(config);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/map/blocks', async (req, res) => {
    try {
      const created = await createMapBlock(req.body || {});
      broadcastSyncEvent('map', getClientId(req));
      res.status(201).json(created);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.put('/api/map/blocks/:id', async (req, res) => {
    try {
      const updated = await updateMapBlock(req.params.id, req.body || {});
      broadcastSyncEvent('map', getClientId(req));
      res.json(updated);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.delete('/api/map/blocks/:id', async (req, res) => {
    try {
      await deleteMapBlock(req.params.id);
      broadcastSyncEvent('map', getClientId(req));
      res.json({ ok: true });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/map/blocks/:id/image', async (req, res) => {
    try {
      const updated = await saveMapBlockImage(req.params.id, String(req.body?.data_url || ''));
      broadcastSyncEvent('map', getClientId(req));
      res.json(updated);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.delete('/api/map/blocks/:id/image', async (req, res) => {
    try {
      const updated = await deleteMapBlockImage(req.params.id);
      broadcastSyncEvent('map', getClientId(req));
      res.json(updated);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/map/placements', async (req, res) => {
    try {
      const created = await createProductPlacement(req.body || {});
      broadcastSyncEvent('map', getClientId(req));
      res.status(201).json(created);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.put('/api/map/placements/:id', async (req, res) => {
    try {
      const updated = await updateProductPlacement(req.params.id, req.body || {});
      broadcastSyncEvent('map', getClientId(req));
      res.json(updated);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.delete('/api/map/placements/:id', async (req, res) => {
    try {
      await deleteProductPlacement(req.params.id);
      broadcastSyncEvent('map', getClientId(req));
      res.json({ ok: true });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/map/seed-sample', async (req, res) => {
    try {
      const data = await seedSampleStoreMap(Boolean(req.body?.force));
      broadcastSyncEvent('map', getClientId(req));
      res.json(data);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/stock-logs', async (_req, res) => {
    try {
      res.json(await getStockLogs());
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/customers', async (_req, res) => {
    try {
      res.json(await getCustomers());
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/customers', async (req, res) => {
    try {
      const created = await createCustomer(req.body);
      broadcastSyncEvent('customers', getClientId(req));
      res.status(201).json(created);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.put('/api/customers/:id', async (req, res) => {
    try {
      const updated = await updateCustomer(req.params.id, req.body);
      broadcastSyncEvent('customers', getClientId(req));
      res.json(updated);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.delete('/api/customers/:id', async (req, res) => {
    try {
      await deleteCustomer(req.params.id);
      broadcastSyncEvent('customers', getClientId(req));
      res.json({ ok: true });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/customers/:id/transactions', async (req, res) => {
    try {
      res.json(await getCustomerDebtTransactions(req.params.id));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/customers/:id/pay-debt', async (req, res) => {
    try {
      const result = await recordDebtPayment(req.params.id, req.body);
      broadcastSyncEvent('customers', getClientId(req));
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/orders', async (_req, res) => {
    try {
      res.json(await getOrdersWithItems());
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/orders', async (req, res) => {
    try {
      const created = await createOrder(req.body);
      broadcastSyncEvent('all', getClientId(req));
      res.status(201).json(created);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/orders/:id/void', async (req, res) => {
    try {
      const voided = await voidOrder(req.params.id, req.body?.reason || '');
      broadcastSyncEvent('all', getClientId(req));
      res.json(voided);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/reports/dashboard', async (req, res) => {
    try {
      const days = Number(req.query.days) === 30 ? 30 : 7;
      res.json(await getDashboardSummary(days));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/settings', async (_req, res) => {
    try {
      res.json(await getSettings());
    } catch (err) {
      handleError(res, err);
    }
  });

  app.put('/api/settings', async (req, res) => {
    try {
      const updated = await updateSettings(req.body);
      broadcastSyncEvent('settings', getClientId(req));
      res.json(updated);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/export/:resource', async (req, res) => {
    try {
      const { filename, content } = await exportCsvResource(req.params.resource);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(content);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/data/reset', async (req, res) => {
    try {
      await resetDemoData();
      const [products, customers, orders, settings, store_map] = await Promise.all([
        getProductsWithDetails(),
        getCustomers(),
        getOrdersWithItems(),
        getSettings(),
        getStoreMap(),
      ]);
      broadcastSyncEvent('all', getClientId(req));
      res.json({ products, customers, orders, settings, store_map, data_dir: getDataDir() });
    } catch (err) {
      handleError(res, err);
    }
  });

  const distDir = options.distDir || path.resolve(process.cwd(), 'dist');
  const shouldServeStatic =
    options.serveStatic ?? process.env.NODE_ENV === 'production';

  if (shouldServeStatic && fs.existsSync(distDir)) {
    app.use('/api', (_req, res) => {
      res.status(404).json({ error: 'API route not found.' });
    });
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

export interface StartServerOptions {
  port?: number;
  host?: string;
  distDir?: string;
  dataDir?: string;
  dbPath?: string;
  serveStatic?: boolean;
  accessToken?: string;
  version?: string;
}

export async function startPosServer(
  options: StartServerOptions = {}
): Promise<{ port: number; server: http.Server; close: () => Promise<void> }> {
  const accessToken = resolveAccessToken(options.accessToken);

  if (options.dataDir) {
    process.env.POS_DATA_DIR = options.dataDir;
  }
  if (options.dbPath) {
    process.env.POS_DB_PATH = options.dbPath;
  }

  await ensureInitialized();

  const app = createPosApp({
    accessToken,
    distDir: options.distDir,
    serveStatic: options.serveStatic,
    version: options.version,
  });

  const port = options.port ?? (Number(process.env.PORT) || 3001);
  const host = options.host || '127.0.0.1';

  const server = await new Promise<http.Server>((resolve, reject) => {
    const srv = app.listen(port, host, () => resolve(srv));
    srv.on('error', reject);
  });

  const address = server.address();
  const actualPort = address && typeof address === 'object' ? address.port : port;

  return {
    port: actualPort,
    server,
    close: async () => {
      closeAllSseClients();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      closeDb();
    },
  };
}
