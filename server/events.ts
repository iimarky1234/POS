import type { Request, Response } from 'express';
import type { ServerSyncEvent, SyncResource } from '../shared/types.ts';

interface SseClient {
  res: Response;
  heartbeat: NodeJS.Timeout;
  cleanup: () => void;
}

const HEARTBEAT_INTERVAL_MS = 25_000;
const clients = new Set<SseClient>();

/**
 * Registers an authenticated Server-Sent Events stream for real-time store sync.
 */
export function registerSseClient(req: Request, res: Response): void {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let closed = false;
  const client: SseClient = {
    res,
    heartbeat: undefined as unknown as NodeJS.Timeout,
    cleanup: () => {
      if (closed) return;
      closed = true;
      clients.delete(client);
      clearInterval(client.heartbeat);
      req.off('close', client.cleanup);
      res.off('error', client.cleanup);
      if (!res.writableEnded) {
        try {
          res.end();
        } catch {
          // Ignore end errors on broken sockets
        }
      }
    },
  };

  client.heartbeat = setInterval(() => {
    if (res.writableEnded || res.destroyed) {
      client.cleanup();
      return;
    }
    try {
      res.write(': ping\n\n');
    } catch {
      client.cleanup();
    }
  }, HEARTBEAT_INTERVAL_MS);
  client.heartbeat.unref?.();

  clients.add(client);
  req.on('close', client.cleanup);
  res.on('error', client.cleanup);

  try {
    res.write('event: connected\ndata: {"ok":true}\n\n');
  } catch {
    client.cleanup();
  }
}

/**
 * Broadcasts a resource invalidation event to every active SSE client.
 */
export function broadcastSyncEvent(type: SyncResource, clientId?: string): void {
  const payload: ServerSyncEvent = {
    type,
    ts: new Date().toISOString(),
    ...(clientId ? { client_id: clientId } : {}),
  };
  const frame = `event: sync\ndata: ${JSON.stringify(payload)}\n\n`;

  for (const client of [...clients]) {
    if (client.res.writableEnded || client.res.destroyed) {
      client.cleanup();
      continue;
    }
    try {
      client.res.write(frame);
    } catch {
      client.cleanup();
    }
  }
}

/**
 * Closes all SSE streams and clears their heartbeat timers for clean server shutdown.
 */
export function closeAllSseClients(): void {
  for (const client of [...clients]) {
    client.cleanup();
  }
}
