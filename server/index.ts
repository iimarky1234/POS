import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { lookupBarcode, testAiBarcodeLookup } from './barcodeLookup.ts';
import {
  buildSampleOrder,
  listCupsPrinters,
  printOrderViaCups,
} from './cupsPrint.ts';
import {
  adjustProductStock,
  bulkCreateProducts,
  bulkDeleteProducts,
  bulkUpdateProducts,
  createCustomer,
  createOrder,
  createProduct,
  deleteCustomer,
  deleteProduct,
  ensureInitialized,
  exportCsvResource,
  getCustomerDebtTransactions,
  getCustomers,
  getDataDir,
  getDashboardSummary,
  getOrdersWithItems,
  getProductsWithDetails,
  getSettings,
  getStockLogs,
  importProductsCsv,
  recordDebtPayment,
  resetDemoData,
  stockInProduct,
  updateCustomer,
  updateProduct,
  updateSettings,
  voidOrder,
} from './store.ts';

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));

function handleError(res: express.Response, err: unknown) {
  const message = err instanceof Error ? err.message : 'Lỗi máy chủ không xác định.';
  res.status(400).json({ error: message });
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: new Date().toISOString(), data_dir: getDataDir() });
});

app.get('/api/bootstrap', async (_req, res) => {
  try {
    const [products, customers, orders, settings] = await Promise.all([
      getProductsWithDetails(),
      getCustomers(),
      getOrdersWithItems(),
      getSettings(),
    ]);
    res.json({ products, customers, orders, settings, data_dir: getDataDir() });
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
    res.status(201).json(await createProduct(req.body));
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/products/bulk-create', async (req, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    res.status(201).json(await bulkCreateProducts(items));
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
    res.json(await importProductsCsv(csvContent, mode));
  } catch (err) {
    handleError(res, err);
  }
});

app.put('/api/products/:id', async (req, res) => {
  try {
    res.json(await updateProduct(req.params.id, req.body));
  } catch (err) {
    handleError(res, err);
  }
});

app.delete('/api/products/:id', async (req, res) => {
  try {
    await deleteProduct(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/products/bulk-delete', async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
    res.json({ ok: true, ...(await bulkDeleteProducts(ids)) });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/products/bulk-update', async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
    const patch: { category?: string; is_quick_access?: boolean } = {};
    if (typeof req.body?.category === 'string') patch.category = req.body.category;
    if (typeof req.body?.is_quick_access === 'boolean') {
      patch.is_quick_access = req.body.is_quick_access;
    }
    res.json({ ok: true, ...(await bulkUpdateProducts(ids, patch)) });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/products/:id/stock-in', async (req, res) => {
  try {
    res.json(await stockInProduct(req.params.id, req.body));
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/products/:id/adjust', async (req, res) => {
  try {
    res.json(await adjustProductStock(req.params.id, req.body));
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
    res.status(201).json(await createCustomer(req.body));
  } catch (err) {
    handleError(res, err);
  }
});

app.put('/api/customers/:id', async (req, res) => {
  try {
    res.json(await updateCustomer(req.params.id, req.body));
  } catch (err) {
    handleError(res, err);
  }
});

app.delete('/api/customers/:id', async (req, res) => {
  try {
    await deleteCustomer(req.params.id);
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
    res.json(await recordDebtPayment(req.params.id, req.body));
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
    res.status(201).json(await createOrder(req.body));
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/orders/:id/void', async (req, res) => {
  try {
    res.json(await voidOrder(req.params.id, req.body?.reason || ''));
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/printers', async (_req, res) => {
  try {
    res.json({ printers: await listCupsPrinters() });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/orders/:id/print-cups', async (req, res) => {
  try {
    const orders = await getOrdersWithItems();
    const order = orders.find((o) => o.id === req.params.id);
    if (!order) {
      res.status(404).json({ error: 'Không tìm thấy hóa đơn.' });
      return;
    }
    const settings = await getSettings();
    const result = await printOrderViaCups(order, settings, req.body?.printer_name);
    res.json({ ok: true, ...result });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/print-cups/sample', async (req, res) => {
  try {
    const settings = await getSettings();
    const result = await printOrderViaCups(buildSampleOrder(), settings, req.body?.printer_name);
    res.json({ ok: true, ...result });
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
    res.json(await updateSettings(req.body));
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

app.post('/api/data/reset', async (_req, res) => {
  try {
    await resetDemoData();
    const [products, customers, orders, settings] = await Promise.all([
      getProductsWithDetails(),
      getCustomers(),
      getOrdersWithItems(),
      getSettings(),
    ]);
    res.json({ products, customers, orders, settings, data_dir: getDataDir() });
  } catch (err) {
    handleError(res, err);
  }
});

export interface StartServerOptions {
  port?: number;
  host?: string;
  distDir?: string;
  dataDir?: string;
  serveStatic?: boolean;
}

export async function startPosServer(
  options: StartServerOptions = {}
): Promise<{ port: number; server: http.Server; close: () => Promise<void> }> {
  if (options.dataDir) {
    process.env.POS_DATA_DIR = options.dataDir;
  }

  const distDir = options.distDir || path.resolve(process.cwd(), 'dist');
  const shouldServeStatic =
    options.serveStatic ?? process.env.NODE_ENV === 'production';

  const runtimeApp = express();
  runtimeApp.use(app);

  if (shouldServeStatic && fs.existsSync(distDir)) {
    runtimeApp.use(express.static(distDir));
    runtimeApp.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  await ensureInitialized();

  const port = options.port ?? (Number(process.env.PORT) || 3001);
  const host = options.host || '127.0.0.1';

  const server = await new Promise<http.Server>((resolve, reject) => {
    const srv = runtimeApp.listen(port, host, () => resolve(srv));
    srv.on('error', reject);
  });

  const address = server.address();
  const actualPort =
    address && typeof address === 'object' ? address.port : port;

  return {
    port: actualPort,
    server,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

if (process.env.POS_ELECTRON !== '1') {
  startPosServer({
    port: Number(process.env.PORT) || 3001,
    host: process.env.HOST || '0.0.0.0',
  }).then(({ port }) => {
    console.log(`[Tạp Hóa POS] API server đang chạy tại http://localhost:${port}`);
  });
}
