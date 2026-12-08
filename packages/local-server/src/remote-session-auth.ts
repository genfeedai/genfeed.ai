import crypto from 'node:crypto';
import type {
  DesktopRemoteSessionScope,
  IDesktopRemotePairingResult,
  IDesktopRemoteSessionRecord,
} from '@genfeedai/contracts/desktop';
import { timingSafeTokenEqual } from './mcp-gateway.registry';

const REMOTE_TOKEN_PREFIX = 'gfr_';
const DEFAULT_PAIRING_TTL_MS = 10 * 60_000;
const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60_000;

const VALID_SCOPES: ReadonlySet<DesktopRemoteSessionScope> = new Set([
  'studio:decide',
  'studio:operate',
  'studio:read',
]);

interface PendingPairing {
  code: string;
  expiresAtMs: number;
  pairingId: string;
  scopes: DesktopRemoteSessionScope[];
}

interface StoredRemoteSession {
  createdAt: string;
  expiresAt: string;
  expiresAtMs: number;
  label: string;
  revokedAt: string | null;
  scopes: DesktopRemoteSessionScope[];
  sessionId: string;
  token: string;
}

export interface RemoteExchangeResult {
  readonly session: IDesktopRemoteSessionRecord;
  readonly token: string;
}

function normalizeScopes(
  scopes: readonly DesktopRemoteSessionScope[],
): DesktopRemoteSessionScope[] {
  const unique = new Set<DesktopRemoteSessionScope>();
  for (const scope of scopes) {
    if (VALID_SCOPES.has(scope)) {
      unique.add(scope);
    }
  }
  // `studio:decide` and `studio:operate` imply read visibility.
  if (unique.has('studio:decide') || unique.has('studio:operate')) {
    unique.add('studio:read');
  }
  return [...unique];
}

/**
 * Manages one-time pairing codes and scoped companion sessions (`gfr_...`) so
 * a mobile or remote browser client can inspect threads and answer Creative
 * Decision Inbox cards without receiving arbitrary host execution authority.
 */
export class RemoteSessionAuthManager {
  private readonly now: () => Date;
  private readonly pairings = new Map<string, PendingPairing>();
  private readonly sessions = new Map<string, StoredRemoteSession>();

  constructor(options?: { now?: () => Date }) {
    this.now = options?.now ?? (() => new Date());
  }

  createPairing(
    requestedScopes: readonly DesktopRemoteSessionScope[],
    ttlMs = DEFAULT_PAIRING_TTL_MS,
  ): IDesktopRemotePairingResult {
    const scopes = normalizeScopes(requestedScopes);
    if (scopes.length === 0) {
      throw new Error('At least one valid remote session scope is required.');
    }

    const nowMs = this.now().getTime();
    const expiresAtMs = nowMs + ttlMs;
    const pairingId = `pair_${crypto.randomBytes(12).toString('base64url')}`;
    const code = crypto.randomBytes(12).toString('base64url');

    this.pairings.set(pairingId, {
      code,
      expiresAtMs,
      pairingId,
      scopes,
    });

    return {
      code,
      expiresAt: new Date(expiresAtMs).toISOString(),
      pairingId,
      scopes,
    };
  }

  exchangePairing(
    code: string,
    label: string,
    requestedScopes?: readonly DesktopRemoteSessionScope[],
    sessionTtlMs = DEFAULT_SESSION_TTL_MS,
  ): RemoteExchangeResult | null {
    const trimmedCode = code.trim();
    if (!trimmedCode) {
      return null;
    }

    const nowMs = this.now().getTime();
    let matched: PendingPairing | null = null;
    for (const pairing of this.pairings.values()) {
      if (timingSafeTokenEqual(pairing.code, trimmedCode)) {
        matched = pairing;
      }
    }

    if (!matched) {
      return null;
    }
    // Consume one-time pairing link immediately, whether expired or valid.
    this.pairings.delete(matched.pairingId);
    if (matched.expiresAtMs <= nowMs) {
      return null;
    }

    // Narrowing only: exchange can request a subset of the pairing grant, never widen it.
    const grantedScopes = requestedScopes
      ? normalizeScopes(requestedScopes).filter((scope) =>
          matched.scopes.includes(scope),
        )
      : [...matched.scopes];
    if (grantedScopes.length === 0) {
      return null;
    }

    const sessionId = `rsess_${crypto.randomBytes(12).toString('base64url')}`;
    const token = `${REMOTE_TOKEN_PREFIX}${crypto.randomBytes(24).toString('base64url')}`;
    const createdAt = new Date(nowMs).toISOString();
    const expiresAtMs = nowMs + sessionTtlMs;
    const expiresAt = new Date(expiresAtMs).toISOString();

    const stored: StoredRemoteSession = {
      createdAt,
      expiresAt,
      expiresAtMs,
      label: label.trim().slice(0, 80) || 'Companion device',
      revokedAt: null,
      scopes: grantedScopes,
      sessionId,
      token,
    };
    this.sessions.set(sessionId, stored);

    return {
      session: this.toPublicRecord(stored),
      token,
    };
  }

  authorize(
    presentedToken: string,
    requiredScope: DesktopRemoteSessionScope,
  ): IDesktopRemoteSessionRecord | null {
    if (!presentedToken?.startsWith(REMOTE_TOKEN_PREFIX)) {
      return null;
    }

    const nowMs = this.now().getTime();
    let matched: StoredRemoteSession | null = null;
    for (const session of this.sessions.values()) {
      if (timingSafeTokenEqual(session.token, presentedToken)) {
        matched = session;
      }
    }

    if (
      !matched ||
      matched.revokedAt !== null ||
      matched.expiresAtMs <= nowMs
    ) {
      return null;
    }

    const hasScope =
      matched.scopes.includes(requiredScope) ||
      matched.scopes.includes('studio:operate');
    if (!hasScope) {
      return null;
    }

    return this.toPublicRecord(matched);
  }

  listSessions(): IDesktopRemoteSessionRecord[] {
    return [...this.sessions.values()].map((session) =>
      this.toPublicRecord(session),
    );
  }

  revokeSession(sessionId: string): boolean {
    const existing = this.sessions.get(sessionId);
    if (!existing || existing.revokedAt !== null) {
      return false;
    }
    existing.revokedAt = this.now().toISOString();
    return true;
  }

  revokeAll(): void {
    this.pairings.clear();
    const revokedAt = this.now().toISOString();
    for (const session of this.sessions.values()) {
      session.revokedAt ??= revokedAt;
    }
  }

  private toPublicRecord(
    session: StoredRemoteSession,
  ): IDesktopRemoteSessionRecord {
    return {
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      label: session.label,
      revokedAt: session.revokedAt,
      scopes: [...session.scopes],
      sessionId: session.sessionId,
    };
  }
}
