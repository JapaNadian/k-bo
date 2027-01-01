// Worker entrypoint (Cloudflare Workers static-assets model).
// Static files from dist/ are served by the ASSETS binding; requests under
// /api/* run_worker_first and are dispatched to the same handlers that
// previously ran as Pages Functions (functions/_middleware + functions/api),
// so auth gating and D1 state logic are unchanged.

import { onRequest as middleware } from '../functions/_middleware';
import { onRequestPost as loginHandler } from '../functions/api/login';
import { onRequestPost as logoutHandler } from '../functions/api/logout';
import { onRequestGet as stateGetHandler, onRequestPut as statePutHandler } from '../functions/api/state';
import { onRequestPost as sheetAppendHandler } from '../functions/api/sheet-append';
import { onRequestGet as sheetCardsHandler } from '../functions/api/sheet-cards';
import { onRequestPost as sheetCategorizeHandler } from '../functions/api/sheet-categorize';
import { onRequestPost as sheetSplitHandler } from '../functions/api/sheet-split';
import { onRequestGet as budgetViewHandler } from '../functions/api/budget-view';

function dispatchApi(request: Request, env: any): Promise<Response> {
  const { pathname } = new URL(request.url);
  const ctx = {
    request,
    env,
    data: {},
    params: {},
    waitUntil: () => undefined,
    passThroughOnException: () => undefined,
    next: async () => env.ASSETS.fetch(request),
  };
  if (pathname === '/api/login' && request.method === 'POST') return loginHandler(ctx);
  if (pathname === '/api/logout' && request.method === 'POST') return logoutHandler(ctx);
  if (pathname === '/api/state') {
    if (request.method === 'GET') return stateGetHandler(ctx);
    if (request.method === 'PUT') return statePutHandler(ctx);
  }
  if (pathname === '/api/sheet-append' && request.method === 'POST') {
    return sheetAppendHandler(ctx);
  }
  if (pathname === '/api/sheet-cards' && request.method === 'GET') {
    return sheetCardsHandler(ctx);
  }
  if (pathname === '/api/sheet-categorize' && request.method === 'POST') {
    return sheetCategorizeHandler(ctx);
  }
  if (pathname === '/api/sheet-split' && request.method === 'POST') {
    return sheetSplitHandler(ctx);
  }
  if (pathname === '/api/budget-view' && request.method === 'GET') {
    return budgetViewHandler(ctx);
  }
  return Promise.resolve(new Response(JSON.stringify({ error: 'Not found' }), { status: 404 }));
}

export default {
  async fetch(request: Request, env: any): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith('/api/')) {
      const ctx = {
        request,
        env,
        data: {},
        params: {},
        waitUntil: () => undefined,
        passThroughOnException: () => undefined,
        next: () => dispatchApi(request, env),
      };
      return middleware(ctx);
    }
    return env.ASSETS.fetch(request);
  },
};
