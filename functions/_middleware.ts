import { getCookie, jsonResponse, SESSION_COOKIE, verifySessionToken } from './_lib/auth';

// Gate all /api/* data endpoints behind the session cookie. Static assets
// (the app shell) are served openly; without a valid session the API
// returns 401 and the SPA shows the password lock screen, so no budget
// data is ever exposed without the password.
export async function onRequest(context: any): Promise<Response> {
  const { request, env, next } = context;
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/') || url.pathname === '/api/login') {
    return next();
  }
  const authed = await verifySessionToken(
    getCookie(request, SESSION_COOKIE),
    env.SESSION_SECRET
  );
  if (!authed) {
    return jsonResponse({ error: 'Authentication required' }, 401);
  }
  return next();
}
