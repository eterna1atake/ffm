import { getActor } from "@/src/infrastructure/auth/actor";

/** Who am I — used by the UI to pick the navigation and the allowed actions. */
export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    return Response.json({ authenticated: true, actor }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ authenticated: false, actor: null }, { status: 200, headers: { "Cache-Control": "no-store" } });
  }
}
