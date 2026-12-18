import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startPosServer } from '../index.ts';
import { closeDb } from '../store.ts';

const TEST_TOKEN = 'test-secret-token';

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
    expect(await validBodyRes.json()).toEqual({ ok: true });

    const validBearerRes = await fetch(`${baseUrl}/api/auth/verify`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TEST_TOKEN}` },
    });
    expect(validBearerRes.status).toBe(200);
    expect(await validBearerRes.json()).toEqual({ ok: true });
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
});
