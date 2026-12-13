// E3: HTTP helpers (cookies, ids, error wrapper, TLS settings).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { UserError } from '../e2-review-store/index.js';

export const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const COOKIE = 'sv_session';

export const httpsPort = Number(process.env.HTTPS_PORT || 3443);
export const certFile = process.env.TLS_CERT || path.join(root, 'certs', 'cert.pem');
export const keyFile = process.env.TLS_KEY || path.join(root, 'certs', 'key.pem');
export const httpsEnabled = fs.existsSync(certFile) && fs.existsSync(keyFile);

export const isUuid = (value) =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export function cookies(header = '') {
  const result = {};
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) {
      const name = part.slice(0, eq).trim();
      result[name] = decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return result;
}

export const wrap = (handler) => (req, res, next) =>
  handler(req, res, next).catch((err) => {
    if (err instanceof UserError) return res.status(err.status).json({ error: err.message });
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  });
