// Local test server: `node dev-server.js` then open http://localhost:3000
// Serves /public and routes /api/* to the same handler Vercel uses.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import handler from './api/[op].js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png' };

http
  .createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname.startsWith('/api/')) {
      let body = '';
      for await (const c of req) body += c;
      const shim = {
        status(c) { res.statusCode = c; return shim; },
        json(o) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); },
        setHeader: (k, v) => res.setHeader(k, v),
      };
      return handler({ method: req.method, query: { ...Object.fromEntries(u.searchParams), op: u.pathname.slice(5) }, body: body ? JSON.parse(body) : {} }, shim);
    }
    const file = path.join(root, u.pathname === '/' ? 'index.html' : path.normalize(u.pathname));
    if (!file.startsWith(root)) return res.writeHead(403).end();
    try {
      const data = await readFile(file);
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }).end(data);
    } catch {
      res.writeHead(404).end('Not found');
    }
  })
  .listen(process.env.PORT || 3000, () => console.log('5000 running at http://localhost:' + (process.env.PORT || 3000)));
