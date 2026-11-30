// عامل الموقع: الملفات الثابتة كما هي، و/api/revoked للائحة الإلغاءات (من أداة الترخيص)
import * as revoked from './functions/api/revoked.js';
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/revoked') {
      const m = request.method;
      const h = m === 'GET' ? revoked.onRequestGet : m === 'POST' ? revoked.onRequestPost : m === 'OPTIONS' ? revoked.onRequestOptions : null;
      if (!h) return new Response('Method not allowed', { status: 405 });
      return h({ request, env, ctx });
    }
    return env.ASSETS.fetch(request);
  },
};
