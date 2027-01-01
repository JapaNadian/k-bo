import { clearSessionCookieHeader } from '../_lib/auth';

export async function onRequestPost(_context: any): Promise<Response> {
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Set-Cookie': clearSessionCookieHeader(),
    },
  });
}
