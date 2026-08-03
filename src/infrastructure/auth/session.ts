import { createHmac, timingSafeEqual } from "node:crypto";
import { DomainError } from "../../domain/shared/errors/DomainError";

export const SESSION_COOKIE = "ffm_session";
const DEFAULT_TTL_HOURS = 12;

type SessionPayload = { sub: string; exp: number };

function secret() {
  const value = process.env.AUTH_SECRET?.trim();
  if (!value || value.length < 16) {
    throw new DomainError(
      "INTERNAL_ERROR",
      "AUTH_SECRET must be set to at least 16 characters when authentication is enabled.",
    );
  }
  return value;
}

function sign(data: string) {
  return createHmac("sha256", secret()).update(data).digest("base64url");
}

/**
 * Stateless signed session: `base64url(payload).hmac`.
 *
 * Chosen over a server-side session table because the warehouse app has a single
 * backend and no logout-everywhere requirement; revocation is covered by
 * `User.isActive`, which is checked on every request.
 */
export function issueSession(userId: string, ttlHours = Number(process.env.AUTH_SESSION_TTL_HOURS) || DEFAULT_TTL_HOURS) {
  const payload: SessionPayload = { sub: userId, exp: Date.now() + ttlHours * 3_600_000 };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return { token: `${body}.${sign(body)}`, expiresAt: new Date(payload.exp) };
}

export function readSession(token: string | undefined | null): SessionPayload | null {
  if (!token) return null;
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;

  const expected = Buffer.from(sign(body));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;

  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString()) as SessionPayload;
    if (!payload.sub || typeof payload.exp !== "number" || payload.exp <= Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

export function sessionCookie(token: string, expiresAt: Date) {
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Expires=${expiresAt.toUTCString()}`,
  ];
  if (process.env.NODE_ENV === "production") parts.push("Secure");
  return parts.join("; ");
}

export function clearedSessionCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}
