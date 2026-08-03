import { clearedSessionCookie } from "@/src/infrastructure/auth/session";

export async function POST() {
  return Response.json({ ok: true }, { status: 200, headers: { "Set-Cookie": clearedSessionCookie() } });
}
