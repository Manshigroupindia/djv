import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';

function createMockRes() {
  const state: {
    statusCode: number;
    body: unknown;
    headers: Record<string, string>;
  } = {
    statusCode: 200,
    body: null,
    headers: {},
  };

  const res = {
    status(code: number) {
      state.statusCode = code;
      return this;
    },
    json(data: unknown) {
      state.body = data;
      return this;
    },
    setHeader(key: string, val: string) {
      state.headers[key] = val;
      return this;
    },
  } as unknown as VercelResponse;

  return { res, state };
}

function collectVercelServerlessFunctions(dir: string, root = dir): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('_')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectVercelServerlessFunctions(full, root));
    } else if (entry.isFile() && /\.(ts|js)$/i.test(entry.name)) {
      results.push(path.relative(root, full).replace(/\\/g, '/'));
    }
  }
  return results.sort();
}

describe('Vercel Hobby Function Limit & Consolidated API Routers', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      DIRECTOR_UID: 'director_uid_123',
      VAULT_SESSION_SECRET: '0123456789abcdef0123456789abcdef_router_test',
    };
    vi.resetModules();
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.restoreAllMocks();
  });

  it('keeps total Vercel Serverless Functions well within Hobby limit (<= 12)', () => {
    const apiDir = path.resolve(process.cwd(), 'api');
    const functions = collectVercelServerlessFunctions(apiDir);
    expect(functions).toEqual([
      'cloudinary.ts',
      'private/media.ts',
      'security.ts',
      'shared-private.ts',
    ]);
    expect(functions.length).toBeLessThanOrEqual(12);
  });

  it('orders vercel.json API rewrites before the SPA catch-all rewrite', () => {
    const vercelConfig = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf8')
    ) as {
      rewrites: Array<{ source: string; destination: string }>;
    };

    const cloudinaryIdx = vercelConfig.rewrites.findIndex(
      (r) => r.source === '/api/cloudinary/:route' && r.destination === '/api/cloudinary?route=:route'
    );
    const securityIdx = vercelConfig.rewrites.findIndex(
      (r) => r.source === '/api/security/:route' && r.destination === '/api/security?route=:route'
    );
    const spaIdx = vercelConfig.rewrites.findIndex((r) => r.source === '/((?!api/).*)');

    expect(cloudinaryIdx).toBeGreaterThanOrEqual(0);
    expect(securityIdx).toBeGreaterThanOrEqual(0);
    expect(spaIdx).toBeGreaterThan(cloudinaryIdx);
    expect(spaIdx).toBeGreaterThan(securityIdx);
  });

  it('routes all /api/cloudinary/* endpoints cleanly via query param and URL path', async () => {
    const { default: cloudinaryRouter } = await import('../api/cloudinary.js');

    // GET /api/cloudinary/health
    const healthRes = createMockRes();
    await cloudinaryRouter(
      { method: 'GET', headers: {}, query: { route: 'health' } } as unknown as VercelRequest,
      healthRes.res
    );
    expect(healthRes.state.statusCode).toBe(200);
    expect((healthRes.state.body as { ok: boolean }).ok).toBe(true);

    // Unauthenticated POST endpoints preserve auth checks (401)
    for (const subRoute of ['upload-signature', 'register', 'private-access', 'delete']) {
      const r = createMockRes();
      await cloudinaryRouter(
        {
          method: 'POST',
          url: `/api/cloudinary/${subRoute}`,
          headers: {},
          query: {},
          body: {},
        } as unknown as VercelRequest,
        r.res
      );
      expect(r.state.statusCode).toBe(401);
    }

    // Unauthenticated GET /api/cloudinary/usage returns 401
    const usageRes = createMockRes();
    await cloudinaryRouter(
      {
        method: 'GET',
        url: '/api/cloudinary/usage',
        headers: {},
        query: { route: 'usage' },
      } as unknown as VercelRequest,
      usageRes.res
    );
    expect(usageRes.state.statusCode).toBe(401);

    // Unknown route returns 404
    const notFoundRes = createMockRes();
    await cloudinaryRouter(
      { method: 'GET', headers: {}, query: { route: 'nonexistent' } } as unknown as VercelRequest,
      notFoundRes.res
    );
    expect(notFoundRes.state.statusCode).toBe(404);
  }, 15000);

  it('routes all /api/security/* endpoints cleanly via query param and URL path', async () => {
    const { default: securityRouter } = await import('../api/security.js');

    for (const subRoute of ['pin', 'folder-pin', 'biometric', 'events', 'threat-capture']) {
      const r = createMockRes();
      await securityRouter(
        {
          method: 'POST',
          url: `/api/security/${subRoute}`,
          headers: {},
          query: { route: subRoute },
          body: {},
        } as unknown as VercelRequest,
        r.res
      );
      expect(r.state.statusCode).toBe(401);
    }

    // Unknown route returns 404
    const notFoundRes = createMockRes();
    await securityRouter(
      { method: 'POST', headers: {}, query: { route: 'unknown' } } as unknown as VercelRequest,
      notFoundRes.res
    );
    expect(notFoundRes.state.statusCode).toBe(404);
  }, 15000);
});
