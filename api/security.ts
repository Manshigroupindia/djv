import type { VercelRequest, VercelResponse } from '@vercel/node';
import biometricHandler from './_handlers/security/biometric.js';
import eventsHandler from './_handlers/security/events.js';
import folderPinHandler from './_handlers/security/folder-pin.js';
import pinHandler from './_handlers/security/pin.js';
import threatCaptureHandler from './_handlers/security/threat-capture.js';
import { sendJson } from './_lib/http.js';

const SECURITY_ROUTES: Record<
  string,
  (req: VercelRequest, res: VercelResponse) => Promise<void>
> = {
  biometric: biometricHandler,
  events: eventsHandler,
  'folder-pin': folderPinHandler,
  pin: pinHandler,
  'threat-capture': threatCaptureHandler,
};

function resolveSecurityRoute(req: VercelRequest): string {
  const rawQuery = req.query?.route;
  const fromQuery = (Array.isArray(rawQuery) ? rawQuery[0] : rawQuery || '').trim();
  if (fromQuery) return fromQuery;

  const pathname = (req.url || '').split('?')[0].replace(/\/+$/, '');
  const prefix = '/api/security/';
  if (pathname.startsWith(prefix)) {
    return pathname.slice(prefix.length).trim();
  }
  return '';
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const route = resolveSecurityRoute(req);
  const target = SECURITY_ROUTES[route];
  if (!target) {
    sendJson(res, 404, {
      error: `Security API route not found: ${route || '(empty)'}`,
      code: 'NOT_FOUND',
    });
    return;
  }
  await target(req, res);
}
