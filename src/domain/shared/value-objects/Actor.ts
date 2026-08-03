import { DomainError } from "../errors/DomainError";

export const ROLES = ["RECEIVER", "QC_INSPECTOR", "WAREHOUSE_OPERATOR", "SUPERVISOR", "ADMIN"] as const;

export type Role = (typeof ROLES)[number];

export type Actor = {
  readonly id: string;
  readonly displayName: string;
  readonly role: Role;
};

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

/**
 * ADMIN passes every check; SUPERVISOR additionally inherits the operational
 * roles so supervisors can unblock the floor without a second account.
 */
const ROLE_IMPLICATIONS: Record<Role, readonly Role[]> = {
  ADMIN: ROLES,
  SUPERVISOR: ["SUPERVISOR", "RECEIVER", "QC_INSPECTOR", "WAREHOUSE_OPERATOR"],
  RECEIVER: ["RECEIVER"],
  QC_INSPECTOR: ["QC_INSPECTOR"],
  WAREHOUSE_OPERATOR: ["WAREHOUSE_OPERATOR"],
};

export function hasRole(actor: Actor, allowed: readonly Role[]) {
  const effective = ROLE_IMPLICATIONS[actor.role] ?? [actor.role];
  return allowed.some((role) => effective.includes(role));
}

export function requireRole(actor: Actor, allowed: readonly Role[], code: "FORBIDDEN_ROLE" | "INSPECTOR_PERMISSION_REQUIRED" = "FORBIDDEN_ROLE") {
  if (!hasRole(actor, allowed)) {
    throw new DomainError(code, undefined, { role: actor.role, allowed });
  }
}
