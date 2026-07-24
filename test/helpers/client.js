// Tiny cookie-jar-aware HTTP client built on the global fetch (Node 18+),
// since fetch itself does not persist cookies between requests like a browser.
class Client {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookies = new Map();
  }

  _cookieHeader() {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  // Public alias — used by tests that need to hand the current cookie jar to
  // something outside this class (e.g. a raw socket.io-client connection).
  cookieHeader() {
    return this._cookieHeader();
  }

  _storeCookies(res) {
    const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : res.headers.get('set-cookie');
    const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
    for (const entry of list) {
      const [pair] = entry.split(';');
      const idx = pair.indexOf('=');
      const name = pair.slice(0, idx);
      const value = pair.slice(idx + 1);
      this.cookies.set(name, value);
    }
  }

  async request(method, urlPath, { body, headers = {}, redirect = 'manual' } = {}) {
    const res = await fetch(this.baseUrl + urlPath, {
      method,
      headers: { Cookie: this._cookieHeader(), ...headers },
      body,
      redirect
    });
    this._storeCookies(res);
    return res;
  }

  get(urlPath, opts) {
    return this.request('GET', urlPath, opts);
  }

  postForm(urlPath, fields, opts = {}) {
    return this.request('POST', urlPath, {
      ...opts,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(opts.headers || {}) },
      body: new URLSearchParams(fields)
    });
  }

  postMultipart(urlPath, formData, opts = {}) {
    return this.request('POST', urlPath, { ...opts, body: formData });
  }

  async extractCsrf(urlPath) {
    const res = await this.get(urlPath);
    const html = await res.text();
    const match = /name="_csrf" value="([^"]+)"/.exec(html);
    return match ? match[1] : null;
  }
}

module.exports = Client;
