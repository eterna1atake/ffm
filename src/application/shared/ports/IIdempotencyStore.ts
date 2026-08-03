export type IdempotencyHit<T> =
  | { outcome: "REPLAY"; response: T; resourceId: string | null }
  | { outcome: "PROCEED" };

/**
 * Replay guard for create-style mutations. The store is transactional: `begin`
 * claims the key, `complete` stores the response, so a retried request with the
 * same key returns the original response instead of creating a second entity.
 */
export interface IIdempotencyStore {
  /**
   * Claims `key` inside `scope`.
   * - REPLAY: the same key + payload already completed — return the stored response.
   * - PROCEED: the caller owns the key and must call `complete`.
   * Throws IDEMPOTENCY_CONFLICT when the key was used with a different payload,
   * and IDEMPOTENT_REQUEST_IN_FLIGHT when a concurrent attempt holds the key.
   */
  begin<T>(input: { scope: string; key: string; payload: unknown; actorId: string }): Promise<IdempotencyHit<T>>;

  complete(input: { scope: string; key: string; response: unknown; resourceId?: string | null }): Promise<void>;

  /** Releases a claimed-but-failed key so the client can retry. */
  abandon(input: { scope: string; key: string }): Promise<void>;
}
