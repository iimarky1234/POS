import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startPosServer } from '../index.ts';
import { closeDb } from '../store.ts';

const TEST_TOKEN = 'test-secret-token';
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_BASE64}`;

interface SseEvent {
  event: string;
  data: string;
}

function parseSseFrame(rawFrame: string): SseEvent | null {
  let event = 'message';
  const dataLines: string[] = [];

  for (const line of rawFrame.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('event:')) {
      event = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trim());
    }
  }

  if (dataLines.length === 0 && event === 'message') {
    return null;
  }

  return { event, data: dataLines.join('\n') };
}

async function openSseStream(url: string, token: string) {
  const controller = new AbortController();
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
    signal: controller.signal,
  });

  if (!res.body) {
    controller.abort();
    throw new Error('SSE response has no body');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const pending: SseEvent[] = [];

  async function nextEvent(timeoutMs = 5000): Promise<SseEvent> {
    if (pending.length > 0) {
      return pending.shift()!;
    }

    const deadline = Date.now() + timeoutMs;
    while (true) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error(`Timed out waiting for SSE event after ${timeoutMs}ms`);
      }

      const readPromise = reader.read();
      const timeoutPromise = new Promise<never>((_, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`Timed out waiting for SSE event after ${timeoutMs}ms`));
        }, remaining);
        timer.unref?.();
      });

      const { done, value } = await Promise.race([readPromise, timeoutPromise]);
      if (done) {
        throw new Error('SSE stream ended before receiving expected event');
      }

      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split(/\r?\n\r?\n/);
      buffer = parts.pop() ?? '';

      for (const part of parts) {
        const parsed = parseSseFrame(part);
        if (parsed) {
          pending.push(parsed);
        }
      }

      if (pending.length > 0) {
        return pending.shift()!;
      }
    }
  }

  async function close(): Promise<void> {
    controller.abort();
    await reader.cancel().catch(() => {});
  }

  return { status: res.status, nextEvent, close };
}

describe('POS HTTP & SSE Server', () => {
  let tmpDir: string;
  let activeServer: Awaited<ReturnType<typeof startPosServer>> | null = null;
  let savedToken: string | undefined;
  let savedDataDir: string | undefined;
  let savedDbPath: string | undefined;

  beforeEach(async () => {
    savedToken = process.env.POS_ACCESS_TOKEN;
    savedDataDir = process.env.POS_DATA_DIR;
    savedDbPath = process.env.POS_DB_PATH;
    delete process.env.POS_ACCESS_TOKEN;
    delete process.env.POS_DB_PATH;

    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'taphoa-pos-srv-test-'));
    closeDb();
  });

  afterEach(async () => {
    if (activeServer) {
      await activeServer.close();
      activeServer = null;
    }
    closeDb();

    if (savedToken === undefined) {
      delete process.env.POS_ACCESS_TOKEN;
    } else {
      process.env.POS_ACCESS_TOKEN = savedToken;
    }
    if (savedDataDir === undefined) {
      delete process.env.POS_DATA_DIR;
    } else {
      process.env.POS_DATA_DIR = savedDataDir;
    }
    if (savedDbPath === undefined) {
      delete process.env.POS_DB_PATH;
    } else {
      process.env.POS_DB_PATH = savedDbPath;
    }

    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  async function bootServer(version = '1.1.0') {
    activeServer = await startPosServer({
      port: 0,
      host: '127.0.0.1',
      dataDir: tmpDir,
      accessToken: TEST_TOKEN,
      serveStatic: false,
      version,
    });
    return `http://127.0.0.1:${activeServer.port}`;
  }

  it('fails closed on startup when POS_ACCESS_TOKEN is missing or blank', async () => {
    await expect(
      startPosServer({
        port: 0,
        host: '127.0.0.1',
        dataDir: tmpDir,
        accessToken: '',
        serveStatic: false,
      })
    ).rejects.toThrow(/POS_ACCESS_TOKEN/);
  });

  it('exposes public GET /api/health without leaking data_dir, dbPath, or accessToken', async () => {
    const baseUrl = await bootServer('9.9.9');
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);

    const body = (await res.json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    expect(body.auth_required).toBe(true);
    expect(body.version).toBe('9.9.9');
    expect(typeof body.time).toBe('string');
    expect(Number.isNaN(Date.parse(String(body.time)))).toBe(false);

    expect('data_dir' in body).toBe(false);
    expect('dbPath' in body).toBe(false);
    expect('accessToken' in body).toBe(false);
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain(tmpDir);
    expect(serialized).not.toContain(TEST_TOKEN);
  });

  it('verifies access tokens on POST /api/auth/verify via body or Bearer header', async () => {
    const baseUrl = await bootServer();

    const missingRes = await fetch(`${baseUrl}/api/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(missingRes.status).toBe(401);

    const wrongRes = await fetch(`${baseUrl}/api/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'wrong-token' }),
    });
    expect(wrongRes.status).toBe(401);

    const validBodyRes = await fetch(`${baseUrl}/api/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: TEST_TOKEN }),
    });
    expect(validBodyRes.status).toBe(200);
    expect(await validBodyRes.json()).toEqual({ ok: true, scope: 'admin' });

    const validBearerRes = await fetch(`${baseUrl}/api/auth/verify`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TEST_TOKEN}` },
    });
    expect(validBearerRes.status).toBe(200);
    expect(await validBearerRes.json()).toEqual({ ok: true, scope: 'admin' });
  });

  it('requires valid Bearer token on protected routes and allows authorized requests', async () => {
    const baseUrl = await bootServer();
    const routes = ['/api/bootstrap', '/api/products', '/api/export/products', '/api/events'];

    for (const route of routes) {
      const unauthRes = await fetch(`${baseUrl}${route}`);
      expect(unauthRes.status).toBe(401);

      const badRes = await fetch(`${baseUrl}${route}`, {
        headers: { Authorization: 'Bearer wrong-token' },
      });
      expect(badRes.status).toBe(401);
    }

    const bootstrapRes = await fetch(`${baseUrl}/api/bootstrap`, {
      headers: { Authorization: `Bearer ${TEST_TOKEN}` },
    });
    expect(bootstrapRes.status).toBe(200);
    const bootstrapBody = (await bootstrapRes.json()) as { products: unknown[] };
    expect(Array.isArray(bootstrapBody.products)).toBe(true);

    const productsRes = await fetch(`${baseUrl}/api/products`, {
      headers: { Authorization: `Bearer ${TEST_TOKEN}` },
    });
    expect(productsRes.status).toBe(200);
    expect(Array.isArray(await productsRes.json())).toBe(true);

    const exportRes = await fetch(`${baseUrl}/api/export/products`, {
      headers: { Authorization: `Bearer ${TEST_TOKEN}` },
    });
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get('content-type')).toContain('text/csv');
    await exportRes.text();

    const controller = new AbortController();
    const eventsRes = await fetch(`${baseUrl}/api/events`, {
      headers: { Authorization: `Bearer ${TEST_TOKEN}` },
      signal: controller.signal,
    });
    expect(eventsRes.status).toBe(200);
    controller.abort();
    await eventsRes.body?.cancel().catch(() => {});
  });

  it('streams real-time SSE sync events for customer and order mutations', async () => {
    const baseUrl = await bootServer();
    const sse = await openSseStream(`${baseUrl}/api/events`, TEST_TOKEN);

    try {
      expect(sse.status).toBe(200);

      const connectedEvt = await sse.nextEvent();
      expect(connectedEvt.event).toBe('connected');
      expect(JSON.parse(connectedEvt.data)).toEqual({ ok: true });

      const custRes = await fetch(`${baseUrl}/api/customers`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${TEST_TOKEN}`,
          'Content-Type': 'application/json',
          'X-Client-Id': 'client-a',
        },
        body: JSON.stringify({
          name: 'Chị Mai SSE',
          phone: '0901234567',
          address: '10 Nguyễn Huệ',
        }),
      });
      expect(custRes.status).toBe(201);

      const custEvt = await sse.nextEvent();
      expect(custEvt.event).toBe('sync');
      const custPayload = JSON.parse(custEvt.data) as {
        type: string;
        ts: string;
        client_id?: string;
      };
      expect(custPayload.type).toBe('customers');
      expect(custPayload.client_id).toBe('client-a');

      const orderRes = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${TEST_TOKEN}`,
          'Content-Type': 'application/json',
          'X-Client-Id': 'client-b',
        },
        body: JSON.stringify({
          items: [{ product_id: 'prod_01', unit_name: 'Gói', quantity: 1 }],
          payment_method: 'cash',
          paid_amount: 5000,
        }),
      });
      expect(orderRes.status).toBe(201);

      const orderEvt = await sse.nextEvent();
      expect(orderEvt.event).toBe('sync');
      const orderPayload = JSON.parse(orderEvt.data) as {
        type: string;
        ts: string;
        client_id?: string;
      };
      expect(orderPayload.type).toBe('all');
      expect(orderPayload.client_id).toBe('client-b');
    } finally {
      await sse.close();
    }
  });

  it('enforces auth, serves immutable uploads safely, blocks path traversal, and broadcasts product image sync', async () => {
    const baseUrl = await bootServer();

    const unauthUpload = await fetch(`${baseUrl}/api/products/prod_01/image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data_url: TINY_PNG_DATA_URL }),
    });
    expect(unauthUpload.status).toBe(401);

    const sse = await openSseStream(`${baseUrl}/api/events`, TEST_TOKEN);
    try {
      expect((await sse.nextEvent()).event).toBe('connected');

      const uploadRes = await fetch(`${baseUrl}/api/products/prod_01/image`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${TEST_TOKEN}`,
          'Content-Type': 'application/json',
          'X-Client-Id': 'img-client',
        },
        body: JSON.stringify({ data_url: TINY_PNG_DATA_URL }),
      });
      expect(uploadRes.status).toBe(200);
      const uploadedProduct = (await uploadRes.json()) as { image_url: string };
      expect(uploadedProduct.image_url.startsWith('/uploads/')).toBe(true);

      const uploadEvt = await sse.nextEvent();
      expect(uploadEvt.event).toBe('sync');
      expect(JSON.parse(uploadEvt.data)).toMatchObject({
        type: 'products',
        client_id: 'img-client',
      });

      const publicRes = await fetch(`${baseUrl}${uploadedProduct.image_url}`);
      expect(publicRes.status).toBe(200);
      expect(publicRes.headers.get('cache-control')).toContain('immutable');
      const pngBytes = Buffer.from(await publicRes.arrayBuffer());
      expect(pngBytes.equals(Buffer.from(TINY_PNG_BASE64, 'base64'))).toBe(true);

      const traversalRes = await fetch(`${baseUrl}/uploads/..%2Fpos.db`);
      expect([400, 404]).toContain(traversalRes.status);
      const traversalBody = await traversalRes.text();
      expect(traversalBody).not.toContain('SQLite format 3');

      const deleteRes = await fetch(`${baseUrl}/api/products/prod_01/image`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${TEST_TOKEN}`,
          'X-Client-Id': 'img-client',
        },
      });
      expect(deleteRes.status).toBe(200);
      const deletedProduct = (await deleteRes.json()) as { image_url: string };
      expect(deletedProduct.image_url).toBe('');

      const deleteEvt = await sse.nextEvent();
      expect(deleteEvt.event).toBe('sync');
      expect(JSON.parse(deleteEvt.data)).toMatchObject({
        type: 'products',
        client_id: 'img-client',
      });

      const afterDeleteRes = await fetch(`${baseUrl}${uploadedProduct.image_url}`);
      expect(afterDeleteRes.status).toBe(404);
    } finally {
      await sse.close();
    }
  });

  it('protects store map endpoints, includes store_map in bootstrap, and streams SSE map sync events', async () => {
    const baseUrl = await bootServer();

    const unauthMap = await fetch(`${baseUrl}/api/map`);
    expect(unauthMap.status).toBe(401);

    const authHeaders = {
      Authorization: `Bearer ${TEST_TOKEN}`,
      'Content-Type': 'application/json',
      'X-Client-Id': 'map-client',
    };

    const mapRes = await fetch(`${baseUrl}/api/map`, {
      headers: { Authorization: `Bearer ${TEST_TOKEN}` },
    });
    expect(mapRes.status).toBe(200);
    const mapBody = (await mapRes.json()) as {
      config: { cols: number; rows: number };
      blocks: unknown[];
      placements: unknown[];
    };
    expect(typeof mapBody.config.cols).toBe('number');
    expect(typeof mapBody.config.rows).toBe('number');
    expect(Array.isArray(mapBody.blocks)).toBe(true);
    expect(Array.isArray(mapBody.placements)).toBe(true);

    const bootstrapRes = await fetch(`${baseUrl}/api/bootstrap`, {
      headers: { Authorization: `Bearer ${TEST_TOKEN}` },
    });
    expect(bootstrapRes.status).toBe(200);
    const bootstrapBody = (await bootstrapRes.json()) as {
      store_map?: { config: unknown; blocks: unknown[]; placements: unknown[] };
    };
    expect(bootstrapBody.store_map).toBeDefined();
    expect(Array.isArray(bootstrapBody.store_map?.blocks)).toBe(true);
    expect(Array.isArray(bootstrapBody.store_map?.placements)).toBe(true);

    const sse = await openSseStream(`${baseUrl}/api/events`, TEST_TOKEN);
    try {
      expect((await sse.nextEvent()).event).toBe('connected');

      const expectMapSync = async () => {
        const evt = await sse.nextEvent();
        expect(evt.event).toBe('sync');
        expect(JSON.parse(evt.data)).toMatchObject({
          type: 'map',
          client_id: 'map-client',
        });
      };

      const createBlockRes = await fetch(`${baseUrl}/api/map/blocks`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          name: 'Kệ SSE Test',
          type: 'shelf',
          tiers: 3,
        }),
      });
      expect(createBlockRes.status).toBe(201);
      const block = (await createBlockRes.json()) as { id: string; name: string };
      await expectMapSync();

      const updateBlockRes = await fetch(`${baseUrl}/api/map/blocks/${block.id}`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ name: 'Kệ SSE Đã Sửa' }),
      });
      expect(updateBlockRes.status).toBe(200);
      expect(((await updateBlockRes.json()) as { name: string }).name).toBe('Kệ SSE Đã Sửa');
      await expectMapSync();

      const createPlacementRes = await fetch(`${baseUrl}/api/map/placements`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          product_id: 'prod_01',
          block_id: block.id,
          tier: 1,
          slot_note: 'Mặt trước',
        }),
      });
      expect(createPlacementRes.status).toBe(201);
      const placement = (await createPlacementRes.json()) as { id: string };
      await expectMapSync();

      const deletePlacementRes = await fetch(`${baseUrl}/api/map/placements/${placement.id}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${TEST_TOKEN}`,
          'X-Client-Id': 'map-client',
        },
      });
      expect(deletePlacementRes.status).toBe(200);
      await expectMapSync();

      const deleteBlockRes = await fetch(`${baseUrl}/api/map/blocks/${block.id}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${TEST_TOKEN}`,
          'X-Client-Id': 'map-client',
        },
      });
      expect(deleteBlockRes.status).toBe(200);
      await expectMapSync();
    } finally {
      await sse.close();
    }
  });

  it('enforces auth, serves public uploads, and broadcasts SSE map sync for block images', async () => {
    const baseUrl = await bootServer();

    const createBlockRes = await fetch(`${baseUrl}/api/map/blocks`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${TEST_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Kệ Ảnh HTTP',
        type: 'shelf',
        tiers: 2,
      }),
    });
    expect(createBlockRes.status).toBe(201);
    const block = (await createBlockRes.json()) as { id: string };

    const unauthUpload = await fetch(`${baseUrl}/api/map/blocks/${block.id}/image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data_url: TINY_PNG_DATA_URL }),
    });
    expect(unauthUpload.status).toBe(401);

    const sse = await openSseStream(`${baseUrl}/api/events`, TEST_TOKEN);
    try {
      expect((await sse.nextEvent()).event).toBe('connected');

      const uploadRes = await fetch(`${baseUrl}/api/map/blocks/${block.id}/image`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${TEST_TOKEN}`,
          'Content-Type': 'application/json',
          'X-Client-Id': 'blk-img-client',
        },
        body: JSON.stringify({ data_url: TINY_PNG_DATA_URL }),
      });
      expect(uploadRes.status).toBe(200);
      const uploadedBlock = (await uploadRes.json()) as { image_url: string };
      expect(uploadedBlock.image_url.startsWith('/uploads/')).toBe(true);

      const uploadEvt = await sse.nextEvent();
      expect(uploadEvt.event).toBe('sync');
      expect(JSON.parse(uploadEvt.data)).toMatchObject({
        type: 'map',
        client_id: 'blk-img-client',
      });

      const publicRes = await fetch(`${baseUrl}${uploadedBlock.image_url}`);
      expect(publicRes.status).toBe(200);
      const pngBytes = Buffer.from(await publicRes.arrayBuffer());
      expect(pngBytes.equals(Buffer.from(TINY_PNG_BASE64, 'base64'))).toBe(true);

      const deleteRes = await fetch(`${baseUrl}/api/map/blocks/${block.id}/image`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${TEST_TOKEN}`,
          'X-Client-Id': 'blk-img-client',
        },
      });
      expect(deleteRes.status).toBe(200);
      const deletedBlock = (await deleteRes.json()) as { image_url: string };
      expect(deletedBlock.image_url).toBe('');

      const deleteEvt = await sse.nextEvent();
      expect(deleteEvt.event).toBe('sync');
      expect(JSON.parse(deleteEvt.data)).toMatchObject({
        type: 'map',
        client_id: 'blk-img-client',
      });

      const afterDeleteRes = await fetch(`${baseUrl}${uploadedBlock.image_url}`);
      expect(afterDeleteRes.status).toBe(404);
    } finally {
      await sse.close();
    }
  });

  it('gzip-compresses large JSON responses when Accept-Encoding includes gzip', async () => {
    const baseUrl = await bootServer();
    const rawResponse = await new Promise<{
      statusCode: number;
      headers: http.IncomingHttpHeaders;
      body: Buffer;
    }>((resolve, reject) => {
      const req = http.get(
        `${baseUrl}/api/bootstrap`,
        {
          headers: {
            Authorization: `Bearer ${TEST_TOKEN}`,
            'Accept-Encoding': 'gzip',
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => {
            resolve({
              statusCode: res.statusCode ?? 0,
              headers: res.headers,
              body: Buffer.concat(chunks),
            });
          });
        }
      );
      req.on('error', reject);
    });

    expect(rawResponse.statusCode).toBe(200);
    expect(rawResponse.headers['content-encoding']).toBe('gzip');
    expect(rawResponse.headers['content-type']).toContain('application/json');
    expect(String(rawResponse.headers.vary || '')).toMatch(/Accept-Encoding/i);
    expect(rawResponse.body[0]).toBe(0x1f);
    expect(rawResponse.body[1]).toBe(0x8b);

    const decoded = JSON.parse(zlib.gunzipSync(rawResponse.body).toString('utf8')) as {
      products: unknown[];
    };
    expect(Array.isArray(decoded.products)).toBe(true);
    expect(decoded.products.length).toBeGreaterThan(0);

    const plainResponse = await new Promise<{
      statusCode: number;
      headers: http.IncomingHttpHeaders;
      body: Buffer;
    }>((resolve, reject) => {
      const req = http.get(
        `${baseUrl}/api/bootstrap`,
        {
          headers: {
            Authorization: `Bearer ${TEST_TOKEN}`,
            'Accept-Encoding': 'identity',
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => {
            resolve({
              statusCode: res.statusCode ?? 0,
              headers: res.headers,
              body: Buffer.concat(chunks),
            });
          });
        }
      );
      req.on('error', reject);
    });

    expect(plainResponse.statusCode).toBe(200);
    expect(plainResponse.headers['content-encoding']).toBeUndefined();
    const plainDecoded = JSON.parse(plainResponse.body.toString('utf8')) as {
      products: unknown[];
    };
    expect(plainDecoded.products.length).toBe(decoded.products.length);
  });

  it('serves public OpenAPI 3.1 spec, llms.txt, and self-contained interactive /api/docs', async () => {
    const baseUrl = await bootServer('2.3.4');

    const specRes = await fetch(`${baseUrl}/api/openapi.json`);
    expect(specRes.status).toBe(200);
    const spec = (await specRes.json()) as {
      openapi: string;
      info: { version: string };
      paths: Record<string, unknown>;
    };
    expect(spec.openapi).toBe('3.1.0');
    expect(spec.info.version).toBe('2.3.4');
    expect(spec.paths['/api/summary']).toBeDefined();
    expect(spec.paths['/api/products/search']).toBeDefined();

    const docsRes = await fetch(`${baseUrl}/api/docs`);
    expect(docsRes.status).toBe(200);
    expect(docsRes.headers.get('content-type')).toContain('text/html');
    const docsHtml = await docsRes.text();
    expect(docsHtml).toContain('/api/openapi.json');
    expect(docsHtml).not.toMatch(/https?:\/\/cdn\./i);

    const llmsRes = await fetch(`${baseUrl}/api/llms.txt`);
    expect(llmsRes.status).toBe(200);
    expect(llmsRes.headers.get('content-type')).toContain('text/plain');
    const llmsText = await llmsRes.text();
    expect(llmsText).toContain('/api/summary');
    expect(llmsText).toContain('/api/products/search');
  });

  it('enforces scoped API keys (read, read_write, admin) and immediate revocation', async () => {
    const baseUrl = await bootServer();

    const adminHeaders = {
      Authorization: `Bearer ${TEST_TOKEN}`,
      'Content-Type': 'application/json',
    };

    const readKeyRes = await fetch(`${baseUrl}/api/keys`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'Read Agent', scope: 'read' }),
    });
    expect(readKeyRes.status).toBe(201);
    const readKeyPayload = (await readKeyRes.json()) as { key: { id: string }; token: string };

    const rwKeyRes = await fetch(`${baseUrl}/api/keys`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'RW Agent', scope: 'read_write' }),
    });
    expect(rwKeyRes.status).toBe(201);
    const rwKeyPayload = (await rwKeyRes.json()) as { key: { id: string }; token: string };

    for (const [token, expectedScope] of [
      [TEST_TOKEN, 'admin'],
      [readKeyPayload.token, 'read'],
      [rwKeyPayload.token, 'read_write'],
    ] as const) {
      const verifyRes = await fetch(`${baseUrl}/api/auth/verify`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(verifyRes.status).toBe(200);
      expect(await verifyRes.json()).toEqual({ ok: true, scope: expectedScope });
    }

    const readAuth = { Authorization: `Bearer ${readKeyPayload.token}` };
    expect((await fetch(`${baseUrl}/api/summary`, { headers: readAuth })).status).toBe(200);
    expect(
      (await fetch(`${baseUrl}/api/products/search?q=mi`, { headers: readAuth })).status
    ).toBe(200);
    expect(
      (await fetch(`${baseUrl}/api/products/prod_01`, { headers: readAuth })).status
    ).toBe(200);
    const ordersRes = await fetch(`${baseUrl}/api/orders?limit=2`, { headers: readAuth });
    expect(ordersRes.status).toBe(200);
    expect(((await ordersRes.json()) as unknown[]).length).toBeLessThanOrEqual(2);

    expect(
      (
        await fetch(`${baseUrl}/api/customers`, {
          method: 'POST',
          headers: { ...readAuth, 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Blocked Customer' }),
        })
      ).status
    ).toBe(403);
    expect((await fetch(`${baseUrl}/api/settings`, { headers: readAuth })).status).toBe(403);
    expect((await fetch(`${baseUrl}/api/keys`, { headers: readAuth })).status).toBe(403);
    expect((await fetch(`${baseUrl}/api/bootstrap`, { headers: readAuth })).status).toBe(403);
    expect(
      (await fetch(`${baseUrl}/api/data/reset`, { method: 'POST', headers: readAuth })).status
    ).toBe(403);

    const rwAuth = { Authorization: `Bearer ${rwKeyPayload.token}` };
    expect(
      (
        await fetch(`${baseUrl}/api/customers`, {
          method: 'POST',
          headers: { ...rwAuth, 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Allowed RW Customer', phone: '0900111222' }),
        })
      ).status
    ).toBe(201);
    expect((await fetch(`${baseUrl}/api/settings`, { headers: rwAuth })).status).toBe(403);
    expect((await fetch(`${baseUrl}/api/keys`, { headers: rwAuth })).status).toBe(403);
    expect((await fetch(`${baseUrl}/api/bootstrap`, { headers: rwAuth })).status).toBe(403);
    expect(
      (await fetch(`${baseUrl}/api/data/reset`, { method: 'POST', headers: rwAuth })).status
    ).toBe(403);

    const revokeRes = await fetch(`${baseUrl}/api/keys/${readKeyPayload.key.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${TEST_TOKEN}` },
    });
    expect(revokeRes.status).toBe(200);
    expect((await fetch(`${baseUrl}/api/summary`, { headers: readAuth })).status).toBe(401);
  });
});
