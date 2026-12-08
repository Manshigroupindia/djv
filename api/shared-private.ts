import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handleSharedPrivateRequest } from './_lib/sharedPrivateService.js';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  await handleSharedPrivateRequest(req, res);
}
