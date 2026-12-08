import type { VercelRequest, VercelResponse } from '@vercel/node';
import deleteHandler from './_handlers/cloudinary/delete.js';
import healthHandler from './_handlers/cloudinary/health.js';
import privateAccessHandler from './_handlers/cloudinary/private-access.js';
import registerHandler from './_handlers/cloudinary/register.js';
import uploadSignatureHandler from './_handlers/cloudinary/upload-signature.js';
import usageHandler from './_handlers/cloudinary/usage.js';
import { sendJson } from './_lib/http.js';

const CLOUDINARY_ROUTES: Record<
  string,
  (req: VercelRequest, res: VercelResponse) => Promise<void>
> = {
  delete: deleteHandler,
  health: healthHandler,
  'private-access': privateAccessHandler,
  register: registerHandler,
  'upload-signature': uploadSignatureHandler,
  usage: usageHandler,
};

function resolveCloudinaryRoute(req: VercelRequest): string {
  const rawQuery = req.query?.route;
  const fromQuery = (Array.isArray(rawQuery) ? rawQuery[0] : rawQuery || '').trim();
  if (fromQuery) return fromQuery;

  const pathname = (req.url || '').split('?')[0].replace(/\/+$/, '');
  const prefix = '/api/cloudinary/';
  if (pathname.startsWith(prefix)) {
    return pathname.slice(prefix.length).trim();
  }
  return '';
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const route = resolveCloudinaryRoute(req);
  const target = CLOUDINARY_ROUTES[route];
  if (!target) {
    sendJson(res, 404, {
      error: `Cloudinary API route not found: ${route || '(empty)'}`,
      code: 'NOT_FOUND',
    });
    return;
  }
  await target(req, res);
}
