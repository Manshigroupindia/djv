import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { loadEnv, type Plugin, type ViteDevServer } from 'vite';

interface ApiHandlerModule {
  default?: (
    req: IncomingMessage & {
      query: Record<string, string | string[]>;
      body: unknown;
    },
    res: ServerResponse & {
      status: (code: number) => unknown;
      json: (data: unknown) => unknown;
      send: (data: unknown) => unknown;
    }
  ) => Promise<void> | void;
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function parseQuery(urlObj: URL): Record<string, string | string[]> {
  const query: Record<string, string | string[]> = {};
  for (const [key, value] of urlObj.searchParams.entries()) {
    const existing = query[key];
    if (existing === undefined) {
      query[key] = value;
    } else if (Array.isArray(existing)) {
      existing.push(value);
    } else {
      query[key] = [existing, value];
    }
  }
  return query;
}

function syncEnvFromDisk(mode: string, rootDir: string): void {
  // Load all variables from .env / .env.local into server process.env ONLY
  // (Vite still exposes only VITE_* variables to the browser bundle).
  const env = loadEnv(mode, rootDir, '');
  for (const [key, value] of Object.entries(env)) {
    if (value.length > 0) {
      process.env[key] = value;
    } else if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

export function localVercelApiPlugin(): Plugin {
  return {
    name: 'djv-local-vercel-api',
    apply: 'serve',
    configureServer(server: ViteDevServer) {
      const rootDir = process.cwd();
      let lastEnvCheckSig = '';

      const refreshEnvIfChanged = () => {
        const files = ['.env', '.env.local', `.env.${server.config.mode}.local`];
        const sig = files
          .map((f) => {
            const p = path.join(rootDir, f);
            try {
              return fs.existsSync(p) ? `${f}:${fs.statSync(p).mtimeMs}` : `${f}:0`;
            } catch {
              return `${f}:0`;
            }
          })
          .join('|');
        if (sig !== lastEnvCheckSig) {
          lastEnvCheckSig = sig;
          syncEnvFromDisk(server.config.mode, rootDir);
        }
      };

      refreshEnvIfChanged();

      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url || '';
        if (!rawUrl.startsWith('/api/')) {
          return next();
        }

        refreshEnvIfChanged();

        const urlObj = new URL(rawUrl, 'http://localhost');
        const relativeApiPath = urlObj.pathname.replace(/^\/api\//, '').replace(/\/+$/, '');
        if (!relativeApiPath || relativeApiPath.includes('..')) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Invalid API path.' }));
          return;
        }

        const apiRoot = path.resolve(rootDir, 'api');
        let candidateTs = path.resolve(apiRoot, `${relativeApiPath}.ts`);
        let routeParam: string | null = null;

        if (!candidateTs.startsWith(apiRoot) || !fs.existsSync(candidateTs)) {
          const segments = relativeApiPath.split('/').filter(Boolean);
          if (segments.length === 2) {
            const routerTs = path.resolve(apiRoot, `${segments[0]}.ts`);
            if (routerTs.startsWith(apiRoot) && fs.existsSync(routerTs)) {
              candidateTs = routerTs;
              routeParam = segments[1];
            }
          }
        }

        if (!candidateTs.startsWith(apiRoot) || !fs.existsSync(candidateTs)) {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: `API endpoint not found: ${urlObj.pathname}` }));
          return;
        }

        try {
          const mod = (await server.ssrLoadModule(candidateTs)) as ApiHandlerModule;
          if (typeof mod.default !== 'function') {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Invalid serverless handler export.' }));
            return;
          }

          const body =
            req.method === 'GET' || req.method === 'HEAD' ? undefined : await readJsonBody(req);
          const query = parseQuery(urlObj);
          if (routeParam && !query.route) {
            query.route = routeParam;
          }

          const vercelReq = Object.assign(req, { query, body });
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

          const vercelRes = Object.assign(res, {
            status(code: number) {
              res.statusCode = code;
              return vercelRes;
            },
            json(data: unknown) {
              if (!res.headersSent) {
                res.setHeader('Content-Type', 'application/json');
              }
              res.end(JSON.stringify(data));
              return vercelRes;
            },
            send(data: unknown) {
              if (typeof data === 'object' && data !== null && !Buffer.isBuffer(data)) {
                return vercelRes.json(data);
              }
              res.end(data as string | Buffer);
              return vercelRes;
            },
          });

          await mod.default(vercelReq, vercelRes);
          if (!res.writableEnded) {
            res.end();
          }
        } catch (err) {
          if (!res.writableEnded) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(
              JSON.stringify({
                error: err instanceof Error ? err.message : 'Local API execution error.',
              })
            );
          }
        }
      });
    },
  };
}
