import {
  createSessionToken,
  jsonResponse,
  sessionCookieHeader,
  timingSafeEqual,
} from '../_lib/auth';

export async function onRequestPost(context: any): Promise<Response> {
  const { request, env } = context;
  if (!env.APP_PASSWORD || !env.SESSION_SECRET) {
    return jsonResponse({ error: 'Server password is not configured' }, 500);
  }
  let body: { password?: unknown };
  try {
    body = (await request.json()) as { password?: unknown };
  } catch {
    return jsonResponse({ error: 'Invalid request' }, 400);
  }
  const password = typeof body.password === 'string' ? body.password : '';
  if (!timingSafeEqual(password, env.APP_PASSWORD)) {
    return jsonResponse({ error: 'Incorrect password' }, 401);
  }
  const token = await createSessionToken(env.SESSION_SECRET);
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Set-Cookie': sessionCookieHeader(token),
    },
  });
}
