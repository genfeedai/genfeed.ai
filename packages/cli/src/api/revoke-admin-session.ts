type RevocationResult = { ok: true } | { ok: false; reason: `HTTP ${number}` | 'network error' };

/** Best-effort server-side revoke of the stored session. */
export async function revokeAdminSession(
  apiUrl: string,
  cookie: string
): Promise<RevocationResult> {
  try {
    const response = await fetch(`${apiUrl}/auth/sign-out`, {
      body: '{}',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
        Origin: new URL(apiUrl).origin,
      },
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    });
    return response.ok ? { ok: true } : { ok: false, reason: `HTTP ${response.status}` };
  } catch {
    // Neither fetch errors nor response bodies are safe to print with credentials.
    return { ok: false, reason: 'network error' };
  }
}
