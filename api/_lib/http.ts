import type { VercelRequest, VercelResponse } from '@vercel/node';
import { HttpError } from './firebaseAdmin.js';

export function sendJson(res: VercelResponse, statusCode: number, payload: unknown): void {
  const rawRes = res as unknown as {
    writableEnded?: boolean;
    destroyed?: boolean;
    headersSent?: boolean;
    statusCode?: number;
    setHeader?: (name: string, value: string) => void;
    end?: (chunk?: string) => void;
    status?: (code: number) => VercelResponse;
    json?: (body: unknown) => VercelResponse;
  };

  if (rawRes.writableEnded || rawRes.destroyed) {
    return;
  }

  let bodyText: string;
  try {
    bodyText = JSON.stringify(payload);
  } catch {
    bodyText = JSON.stringify({
      error: 'Response serialization failed.',
      code: 'SERIALIZATION_ERROR',
    });
  }

  if (typeof rawRes.setHeader === 'function' && !rawRes.headersSent) {
    rawRes.setHeader('Content-Type', 'application/json; charset=utf-8');
    rawRes.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  }

  if (typeof rawRes.status === 'function' && typeof rawRes.json === 'function') {
    if (!rawRes.headersSent) {
      rawRes.status(statusCode).json(JSON.parse(bodyText));
      return;
    }
  }

  if (!rawRes.headersSent) {
    rawRes.statusCode = statusCode;
  }
  if (typeof rawRes.end === 'function') {
    rawRes.end(bodyText);
  }
}

export function sendErrorResponse(res: VercelResponse, err: unknown): void {
  if (err instanceof HttpError) {
    sendJson(res, err.statusCode, {
      error: err.message,
      code: err.code,
    });
    return;
  }

  const message =
    err instanceof Error ? err.message : 'An unexpected server error occurred.';
  console.error('[API Unhandled Error]', message);
  sendJson(res, 500, {
    error: message,
    code: 'INTERNAL_SERVER_ERROR',
  });
}

export function parseRequestBody<T extends Record<string, unknown>>(req: VercelRequest): T {
  const raw = req.body as unknown;
  if (!raw) return {} as T;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === 'object' ? (parsed as T) : ({} as T);
    } catch {
      throw new HttpError(400, 'Request body must be valid JSON.', 'INVALID_JSON_BODY');
    }
  }
  if (Buffer.isBuffer(raw)) {
    try {
      const parsed = JSON.parse(raw.toString('utf8')) as unknown;
      return parsed && typeof parsed === 'object' ? (parsed as T) : ({} as T);
    } catch {
      throw new HttpError(400, 'Request body must be valid JSON.', 'INVALID_JSON_BODY');
    }
  }
  if (typeof raw === 'object') {
    return raw as T;
  }
  return {} as T;
}

export function assertPostMethod(
  method: string | undefined,
  res: VercelResponse
): boolean {
  if (method !== 'POST') {
    if (typeof (res as unknown as { setHeader?: unknown }).setHeader === 'function') {
      res.setHeader('Allow', 'POST');
    }
    sendJson(res, 405, {
      error: 'Method Not Allowed. Use POST.',
      code: 'METHOD_NOT_ALLOWED',
    });
    return false;
  }
  return true;
}

export function assertGetMethod(
  method: string | undefined,
  res: VercelResponse
): boolean {
  if (method !== 'GET') {
    if (typeof (res as unknown as { setHeader?: unknown }).setHeader === 'function') {
      res.setHeader('Allow', 'GET');
    }
    sendJson(res, 405, {
      error: 'Method Not Allowed. Use GET.',
      code: 'METHOD_NOT_ALLOWED',
    });
    return false;
  }
  return true;
}
