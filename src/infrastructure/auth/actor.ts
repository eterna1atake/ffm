import { DomainError } from "../../domain/shared/errors/DomainError";
import { isRole, type Actor, type Role } from "../../domain/shared/value-objects/Actor";
import { prisma } from "../prisma/client";
import { SESSION_COOKIE, readSession } from "./session";

const authDisabled = () => process.env.AUTH_DISABLED === "true";

function cookieValue(request: Request, name: string) {
  const header = request.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return undefined;
}

/**
 * The single authentication boundary.
 *
 * With `AUTH_DISABLED=true` (local dev, demos) a stub actor is returned and the
 * `x-ffm-actor-*` headers may override it — that override is *only* honoured in
 * that mode, so it can never become a production bypass.
 */
export async function getActor(request: Request): Promise<Actor> {
  if (authDisabled()) {
    const headerId = request.headers.get("x-ffm-actor-id")?.trim();
    const headerRole = request.headers.get("x-ffm-actor-role")?.trim().toUpperCase();
    const envRole = process.env.DEV_ACTOR_ROLE?.trim().toUpperCase();
    const id = headerId || process.env.DEV_ACTOR_ID?.trim() || "dev-operator";
    const role: Role = isRole(headerRole) ? headerRole : isRole(envRole) ? envRole : "ADMIN";
    return { id, displayName: id, role };
  }

  const session = readSession(cookieValue(request, SESSION_COOKIE));
  if (!session) throw new DomainError("AUTHENTICATION_REQUIRED");

  // Read on every request so deactivating a user takes effect immediately.
  const user = await prisma.user.findFirst({ where: { id: session.sub, isActive: true } });
  if (!user) throw new DomainError("AUTHENTICATION_REQUIRED", undefined, { userId: session.sub });

  return { id: user.id, displayName: user.displayName, role: user.role };
}
