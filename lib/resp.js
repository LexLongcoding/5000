// Tiny Redis client over a plain redis:// or rediss:// connection (no packages needed).
// Used when the database gives a connection URL (e.g. Vercel's "Redis" integration: KV_REDIS_URL).
import net from 'node:net';
import tls from 'node:tls';

function encode(args) {
  let out = `*${args.length}\r\n`;
  for (const a of args) {
    const s = String(a);
    out += `$${Buffer.byteLength(s)}\r\n${s}\r\n`;
  }
  return out;
}

// Parse one RESP reply starting at i. Returns [value, nextIndex] or null if incomplete.
function parse(b, i) {
  if (i >= b.length) return null;
  const nl = b.indexOf('\r\n', i);
  if (nl < 0) return null;
  const type = String.fromCharCode(b[i]);
  const line = b.toString('utf8', i + 1, nl);
  let j = nl + 2;
  switch (type) {
    case '+': return [line, j];
    case '-': return [new Error(line), j];
    case ':': return [Number(line), j];
    case '$': {
      const n = Number(line);
      if (n < 0) return [null, j];
      if (b.length < j + n + 2) return null;
      return [b.toString('utf8', j, j + n), j + n + 2];
    }
    case '*': {
      const n = Number(line);
      if (n < 0) return [null, j];
      const arr = [];
      for (let k = 0; k < n; k++) {
        const r = parse(b, j);
        if (!r) return null;
        arr.push(r[0]);
        j = r[1];
      }
      return [arr, j];
    }
    default:
      throw new Error('Unexpected reply from Redis');
  }
}

export function makeRespConnection(url) {
  const u = new URL(url);
  const secure = u.protocol === 'rediss:';
  let sock = null;
  let buf = Buffer.alloc(0);
  let pending = [];

  const failAll = (e) => {
    const p = pending;
    pending = [];
    p.forEach((x) => x.reject(e));
  };

  function send(args) {
    return new Promise((resolve, reject) => {
      pending.push({ resolve, reject });
      sock.write(encode(args));
    });
  }

  function open() {
    const opts = { host: u.hostname, port: Number(u.port || 6379) };
    sock = secure ? tls.connect({ ...opts, servername: u.hostname }) : net.connect(opts);
    sock.setNoDelay(true);
    sock.setTimeout(10000, () => sock && sock.destroy(new Error('Database timed out')));
    sock.on('data', (chunk) => {
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
      for (;;) {
        const r = parse(buf, 0);
        if (!r) break;
        buf = buf.subarray(r[1]);
        const p = pending.shift();
        if (!p) continue;
        r[0] instanceof Error ? p.reject(r[0]) : p.resolve(r[0]);
      }
    });
    sock.on('error', (e) => failAll(e));
    sock.on('close', () => {
      failAll(new Error('Database connection closed'));
      sock = null;
      buf = Buffer.alloc(0);
    });
    const user = decodeURIComponent(u.username || '');
    const pass = decodeURIComponent(u.password || '');
    if (pass) send(user && user !== 'default' ? ['AUTH', user, pass] : ['AUTH', pass]).catch(() => {});
    const db = u.pathname.replace('/', '');
    if (db) send(['SELECT', db]).catch(() => {});
  }

  return {
    async cmd(...args) {
      if (!sock) open();
      return send(args);
    },
    close() {
      if (sock) {
        sock.end();
        sock = null;
      }
    },
  };
}
