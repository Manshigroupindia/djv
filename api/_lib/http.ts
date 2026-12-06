import type { VercelResponse } from '@vercel/node';
import { HttpError } from './firebaseAdmin.js';

export function sendErrorResponse(res: VercelResponse, err: unknown): void {
  if (err instanceof HttpError) {
    res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
    });
    return;
  }

  const message =
    err instanceof Error ? err.message : 'An unexpected server error occurred.';
  res.status(500).json({
    error: message,
    code: 'INTERNAL_SERVER_ERROR',
  });
}

export function assertPostMethod(
  method: string | undefined,
  res: VercelResponse
): boolean {
  if (method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Method Not Allowed. Use POST.', code: 'METHOD_NOT_ALLOWED' });
    return false;
  }
  return true;
}

export function assertGetMethod(
  method: string | undefined,
  res: VercelResponse
): boolean {
  if (method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ error: 'Method Not Allowed. Use GET.', code: 'METHOD_NOT_ALLOWED' });
    return false;
  }
  return true;
}
