import { z } from "zod";
import { DomainError } from "@/src/domain/shared/errors/DomainError";
import { verifyPassword } from "@/src/infrastructure/auth/password";
import { issueSession, sessionCookie } from "@/src/infrastructure/auth/session";
import { mapErrorToResponse } from "@/src/infrastructure/http/error-mapper";
import { readJson } from "@/src/infrastructure/http/request";
import { prisma } from "@/src/infrastructure/prisma/client";

const schema = z.object({ username: z.string().min(1).max(100), password: z.string().min(1).max(200) });

export async function POST(request: Request) {
  try {
    const { username, password } = await readJson(request, schema);
    const user = await prisma.user.findFirst({ where: { username, isActive: true } });

    // Same error for unknown user and wrong password — no account enumeration.
    const ok = user ? await verifyPassword(password, user.passwordHash) : false;
    if (!user || !ok) throw new DomainError("AUTHENTICATION_REQUIRED", "Invalid username or password.");

    const session = issueSession(user.id);
    return Response.json(
      { user: { id: user.id, username: user.username, displayName: user.displayName, role: user.role } },
      { status: 200, headers: { "Set-Cookie": sessionCookie(session.token, session.expiresAt) } },
    );
  } catch (error) {
    return mapErrorToResponse(error);
  }
}
