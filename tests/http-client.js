import fs from 'node:fs';
import tls from 'node:tls';
import config from '../src/config/index.js';

const secure = config.https.key && config.https.cert;
// доверяем самоподписанному сертификату приложения, проверка TLS остается включенной
if (secure) tls.setDefaultCACertificates([...tls.getCACertificates(), fs.readFileSync(config.https.cert, 'utf8')]);
export const BASE = process.env.TEST_URL
  || (secure ? `https://localhost:${config.https.port}` : `http://localhost:${config.port}`);

export class Client {
  constructor() { this.cookie = ''; this.csrf = ''; }

  async req(method, path, body, { json = false } = {}) {
    const headers = { Cookie: this.cookie };
    let payload;
    if (body) {
      if (json) { headers['Content-Type'] = 'application/json'; headers['X-CSRF-Token'] = this.csrf; payload = JSON.stringify(body); }
      else { headers['Content-Type'] = 'application/x-www-form-urlencoded'; payload = new URLSearchParams({ _csrf: this.csrf, ...body }).toString(); }
    }
    const res = await fetch(BASE + path, { method, headers, body: payload, redirect: 'manual' });
    const set = res.headers.getSetCookie?.() || [];
    if (set.length) this.cookie = set.map((c) => c.split(';')[0]).join('; ');
    const text = await res.text();
    const m = text.match(/name="csrf-token" content="([a-f0-9]+)"/);
    if (m) this.csrf = m[1];
    return { status: res.status, location: res.headers.get('location'), text, json: () => JSON.parse(text) };
  }

  get(path) { return this.req('GET', path); }
  post(path, body, opts) { return this.req('POST', path, body || {}, opts); }

  async login(email, password) {
    await this.get('/login');
    const r = await this.post('/login', { email, password });
    await this.get(r.location || '/');
    return r;
  }

  /** Текст flash-сообщения на странице после перенаправления */
  async follow(r) {
    const page = await this.get(r.location);
    const m = page.text.match(/class="alert alert-(\w+)" role="alert">([^<]*)</);
    return { page, type: m?.[1], message: m?.[2]?.trim() };
  }
}
