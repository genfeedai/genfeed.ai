import { AgentFailureReason } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';
import {
  formatAgentError,
  formatAgentFailureMessage,
  isRetiredModelError,
  resolveReloadedAgentError,
  serializeAgentError,
} from './format-agent-error.util';

describe('formatAgentError', () => {
  it.each([
    [
      { source: 'acknowledgement', status: 504 },
      'Turn acknowledgement timed out',
    ],
    [{ source: 'stream_recovery', status: 408 }, 'Run timed out'],
    [{ source: 'provider', status: 504 }, 'Provider temporarily unavailable'],
    [{ source: 'network', status: 0 }, 'Connection interrupted'],
  ] as const)(
    'classifies structured %s errors without raw-string guessing',
    (input, title) => {
      expect(formatAgentError(input).title).toBe(title);
    },
  );

  it.each([
    'This approval expired. Prepare the action again.',
    {
      message: 'This approval expired. Prepare the action again.',
      source: 'api' as const,
      status: 409,
    },
  ])('explains an expired approval without suggesting a retry: %s', (input) => {
    expect(formatAgentError(input)).toMatchObject({
      title: 'Approval expired',
      summary:
        'The approval window for this action has ended. The action was not run.',
      recovery:
        'Ask the agent to prepare this action again, then approve the new proposal.',
      reason: AgentFailureReason.ACTION_NOT_ALLOWED,
      isConfigurationError: false,
      isRetryable: false,
    });
    expect(formatAgentFailureMessage(input)).toContain('Approval expired');
  });

  it('reports a refused workflow step as not allowed, not as a network fault', () => {
    expect(
      formatAgentError(
        'Nodes failed: act: Action review-gate.timeout.resolve is not available in this workflow',
      ),
    ).toMatchObject({
      isRetryable: false,
      reason: AgentFailureReason.ACTION_NOT_ALLOWED,
      title: 'Step not allowed',
    });
  });

  it.each([
    [
      'Nodes failed: clip: Provider out of credit: fal reported insufficient credit for this request.',
      AgentFailureReason.MODEL_UNAVAILABLE,
    ],
    [
      'Nodes failed: clip: This model has been discontinued by its provider.',
      AgentFailureReason.MODEL_UNAVAILABLE,
    ],
    [
      'Nodes failed: clip: Your fal account is out of credit: Add credit to the fal account connected to Genfeed, then try again.',
      AgentFailureReason.PROVIDER_ACCESS_DENIED,
    ],
    [
      'Insufficient credits: 20 required, 5 available',
      AgentFailureReason.INSUFFICIENT_CREDITS,
    ],
  ])('tells a refused model apart from an empty wallet: %s', (raw, reason) => {
    expect(formatAgentError(raw).reason).toBe(reason);
  });

  it('never exposes localhost health checks in production recovery copy', () => {
    const formatted = formatAgentError({ source: 'network', status: 0 });
    expect(`${formatted.summary} ${formatted.recovery}`).not.toMatch(
      /localhost|127\.0\.0\.1/i,
    );
  });

  it('classifies the message inside a structured API error instead of rendering its transport envelope', () => {
    const formatted = formatAgentError({
      message: 'Generation failed: 500',
      source: 'api',
      status: 500,
    });

    expect(formatted.title).toBe('Connection interrupted');
    expect(formatted.detail).toBeNull();
  });

  it('maps missing provider credentials to configuration guidance', () => {
    const formatted = formatAgentError(
      'OPENROUTER_API_KEY is not configured for this environment',
    );

    expect(formatted.title).toBe('AI provider not connected');
    expect(formatted.isConfigurationError).toBe(true);
    expect(formatted.isRetryable).toBe(false);
  });

  it('maps a missing key for any language-model provider to configuration guidance', () => {
    for (const message of [
      'Missing provider key: OPENROUTER_API_KEY',
      'Missing provider key: OPENAI_API_KEY',
      'Missing provider key: ANTHROPIC_API_KEY',
    ]) {
      expect(formatAgentError(message)).toMatchObject({
        isConfigurationError: true,
        isRetryable: false,
        title: 'AI provider not connected',
      });
    }
  });

  it('marks only known transient failures as immediately retryable', () => {
    expect(
      formatAgentError({ source: 'acknowledgement', status: 504 }),
    ).toMatchObject({ isRetryable: true });
    expect(
      formatAgentError('Request failed with status code 503'),
    ).toMatchObject({ isRetryable: true });
    expect(formatAgentError({ source: 'provider', status: 401 })).toMatchObject(
      {
        isRetryable: false,
        title: 'Provider authentication failed',
      },
    );
    expect(formatAgentError('Unknown terminal failure')).toMatchObject({
      isRetryable: false,
      title: 'Run failed',
    });
  });

  it('does not map user not found to provider-connection guidance', () => {
    const formatted = formatAgentError('user not found');

    expect(formatted.title).not.toBe('AI provider not connected');
    expect(formatted.isConfigurationError).toBe(false);
    expect(formatted.title).toBe('Run failed');
  });

  it('classifies explicit rate-limit phrasing and status-code 429', () => {
    expect(formatAgentError('rate limit exceeded').title).toBe(
      'Provider rate limited',
    );
    expect(formatAgentError('Request failed with status code 429').title).toBe(
      'Provider rate limited',
    );
  });

  it('does not treat embedded 429 digits as rate limits', () => {
    expect(formatAgentError('context length 4290 tokens').title).not.toBe(
      'Provider rate limited',
    );
    expect(formatAgentError('status code 4290').title).not.toBe(
      'Provider rate limited',
    );
  });

  it('classifies status-code 5xx provider outages', () => {
    expect(formatAgentError('Request failed with status code 503').title).toBe(
      'Provider temporarily unavailable',
    );
    // 502 is treated as connection/gateway interruption (local proxy + provider).
    expect(formatAgentError('bad gateway from provider').title).toBe(
      'Connection interrupted',
    );
  });

  it('maps a bare model-route 404 to the admin-switchable default recovery', () => {
    const formatted = formatAgentError('Request failed with status code 404');

    expect(formatted.title).toBe('Chat model unavailable');
    expect(formatted.summary).toMatch(/provider endpoint.*privacy policy/i);
    expect(formatted.recovery).toMatch(/Admin.*Models/i);
    expect(formatted.isConfigurationError).toBe(true);
  });

  it('preserves model-route recovery for a structured provider 404', () => {
    expect(formatAgentError({ source: 'provider', status: 404 }).title).toBe(
      'Chat model unavailable',
    );
  });

  it('maps bare Generation failed: 500 to connection-interrupted (local API reload)', () => {
    expect(formatAgentError('Generation failed: 500').title).toBe(
      'Connection interrupted',
    );
    expect(formatAgentError('Generation failed: 502').summary).toMatch(
      /server error mid-request/i,
    );
  });

  it('maps thread UI-action 403s to our API refusal, not a provider block', () => {
    // Confirm-generate hops through POST /v1/images. A 403 there is our
    // allowlist / brand / org check — ErrorResponse.forbidden() — not Replicate
    // rejecting the account. The generic /403|forbidden/ rule used to say
    // "Provider access denied".
    const formatted = formatAgentError(
      'Failed to respond to UI action: 403 - Insufficient permissions',
    );

    expect(formatted.title).toBe('Action not allowed');
    expect(formatted.summary).toMatch(/API refused/i);
    expect(formatted.title).not.toBe('Provider access denied');
    expect(formatted.detail).toMatch(/Insufficient permissions/i);
  });

  it('does not tell the operator to switch to Auto when no models are enabled', () => {
    const formatted = formatAgentError(
      'Failed to respond to UI action: 403 - No models enabled for this workspace',
    );

    expect(formatted.title).toBe('Action not allowed');
    expect(formatted.summary).toMatch(/no models enabled/i);
    expect(formatted.recovery).toMatch(/Org Settings/i);
    expect(formatted.recovery).not.toMatch(/switch to auto/i);
    expect(formatted.title).not.toBe('Provider access denied');
  });

  it('keeps a specific UI-action 403 detail when the hop named the real reason', () => {
    const formatted = formatAgentError(
      'Failed to respond to UI action: 403 - Model not enabled for this organization',
    );

    expect(formatted.title).toBe('Action not allowed');
    expect(formatted.detail).toMatch(/Model not enabled/i);
    expect(formatted.recovery).not.toMatch(/switch to auto/i);
    expect(formatted.recovery).toMatch(/enabled for this workspace/i);
    expect(formatted.title).not.toBe('Provider access denied');
  });

  it('does not tell the operator to switch models when the workspace id is missing', () => {
    const formatted = formatAgentError(
      'Failed to respond to UI action: 403 - Organization context is required',
    );

    expect(formatted.title).toBe('Workspace missing on this request');
    expect(formatted.summary).toMatch(/workspace/i);
    expect(formatted.recovery).toMatch(/refresh/i);
    expect(formatted.recovery).not.toMatch(/switch to auto/i);
    expect(formatted.title).not.toBe('Provider access denied');
  });

  it('does not call a cancelled generate a connection interrupt', () => {
    // The abort hook used to cancel Replicate when the POST body finished,
    // then Nest turned GenerationCancelledError into 500. The generic
    // UI-action-500 rule said "local reload". Vincent did not reload.
    const formatted = formatAgentError(
      'Failed to respond to UI action: 500 - Request failed with status code 500: Cancelled by user',
    );

    expect(formatted.title).toBe('Generate was cancelled');
    expect(formatted.summary).toMatch(/stopped before the image finished/i);
    expect(formatted.title).not.toBe('Connection interrupted');
    expect(formatted.recovery).toMatch(/retry/i);
    expect(formatted.isConfigurationError).toBe(false);
  });

  it('maps thread UI-action axios 500s to connection-interrupted, not provider outage', () => {
    // Confirm-generate waits on POST /v1/images through the same API. When that
    // hop 500s (proxy timeout, hung Replicate call, local reload) axios says
    // "Request failed with status code 500" and the UI-action wrapper repeats
    // the 500. That must not read as "the model provider is down".
    const formatted = formatAgentError(
      'Failed to respond to UI action: 500 - Request failed with status code 500',
    );

    expect(formatted.title).toBe('Connection interrupted');
    expect(formatted.summary).toMatch(/server error mid-request/i);
    expect(formatted.title).not.toBe('Provider temporarily unavailable');
  });

  it('classifies local API / proxy connection failures', () => {
    expect(formatAgentError('connect ECONNREFUSED 127.0.0.1:4635').title).toBe(
      'Connection interrupted',
    );
    expect(formatAgentError('Failed to fetch').title).toBe(
      'Connection interrupted',
    );
    expect(formatAgentError('socket hang up').title).toBe(
      'Connection interrupted',
    );
  });

  it('classifies stream recovery timeouts', () => {
    expect(
      formatAgentError('Agent run did not finish before the recovery timeout.')
        .title,
    ).toBe('Run timed out');
  });

  it('classifies Prisma invalid-invocation dumps', () => {
    expect(
      formatAgentError(
        'Invalid `prisma.post.create()` invocation:\n{ data: { visibility: "public" } }\nUnknown argument `visibility`.',
      ).title,
    ).toBe('Data save failed');
  });

  it('still extracts a Failed at: context line as safe detail', () => {
    const formatted = formatAgentError(
      ['rate limit exceeded', 'Failed at: generate', ''].join('\n'),
    );

    expect(formatted.detail).toBe('Failed at: generate');
  });

  it('ignores a Failed at: line with nothing after the label', () => {
    expect(
      formatAgentError(['rate limit exceeded', 'Failed at:'].join('\n')).detail,
    ).toBeNull();
  });

  it('scans a padding-only Failed at: line in linear time', () => {
    // `\s*[^\r\n]+` overlapped on spaces, so a line of pure padding forced the
    // engine to retry every split of it. Budget is generous — the old form took
    // seconds on this input, the new one is sub-millisecond.
    const started = performance.now();
    formatAgentError(
      ['rate limit exceeded', `Failed at:${' '.repeat(40_000)}`].join('\n'),
    );

    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it('still classifies an already-formatted provider auth error', () => {
    // The composer used to receive `${title}: ${summary}` and format it a
    // second time. The concatenated string matched no pattern, so a real 401
    // surfaced as the generic "Run failed / The agent hit an error".
    const formatted = formatAgentError(
      'Provider authentication failed: The model provider rejected the credentials for this request.',
    );

    expect(formatted.title).toBe('Provider authentication failed');
    expect(formatted.isConfigurationError).toBe(true);
  });

  it('classifies session Authentication required separately from provider 401s', () => {
    // Must win over the connection pattern's "failed to fetch" substring and
    // over the generic provider-401 matcher.
    const session = formatAgentError(
      'Failed to fetch threads: 401 - Authentication required',
    );
    expect(session.title).toBe('Session expired');
    expect(session.recovery).toMatch(/sign in again/i);
    expect(session.isConfigurationError).toBe(false);

    const provider = formatAgentError(
      'Failed to respond to UI action: 401 - The model provider rejected the credentials for this request.',
    );
    expect(provider.title).toBe('Provider authentication failed');
    expect(provider.recovery).toMatch(/provider API key/i);
    expect(provider.isConfigurationError).toBe(true);
  });

  it('does not treat arbitrary 5xx-looking numbers as provider outages', () => {
    expect(formatAgentError('prompt used 512 tokens').title).not.toBe(
      'Provider temporarily unavailable',
    );
    expect(formatAgentError('status code 5120').title).not.toBe(
      'Provider temporarily unavailable',
    );
  });
});

describe('shared failure classification', () => {
  it.each([
    [
      'OPENROUTER_API_KEY not configured',
      AgentFailureReason.PROVIDER_CONFIGURATION,
    ],
    ['insufficient credits', AgentFailureReason.INSUFFICIENT_CREDITS],
    ['HTTP 429', AgentFailureReason.RATE_LIMITED],
    ['stream recovery timeout', AgentFailureReason.TIMEOUT],
    ['Invalid prisma.post.create', AgentFailureReason.DATA_SAVE_FAILED],
    ['session expired', AgentFailureReason.SESSION_EXPIRED],
    ['ECONNRESET', AgentFailureReason.CONNECTION_INTERRUPTED],
    ['Cancelled by user', AgentFailureReason.CANCELLED],
    ['invalid api key', AgentFailureReason.PROVIDER_AUTHENTICATION],
    ['Organization context is required', AgentFailureReason.WORKSPACE_MISSING],
    [
      'No models enabled for this workspace',
      AgentFailureReason.ACTION_NOT_ALLOWED,
    ],
    ['HTTP 404', AgentFailureReason.MODEL_UNAVAILABLE],
    [
      'The model Old Flux was retired. Pick a new model, then run it again.',
      AgentFailureReason.MODEL_UNAVAILABLE,
    ],
    ['forbidden', AgentFailureReason.PROVIDER_ACCESS_DENIED],
    ['HTTP 503', AgentFailureReason.PROVIDER_UNAVAILABLE],
    ['an unexpected error', AgentFailureReason.UNKNOWN],
  ])('classifies %s with a stable queryable reason', (raw, reason) => {
    expect(formatAgentError(raw).reason).toBe(reason);
  });

  it('names a retired model and says what to do next', () => {
    expect(
      formatAgentError(
        'The model Old Flux was retired. Pick a new model, then run it again.',
      ),
    ).toMatchObject({
      summary:
        'The model Old Flux was retired, so this run stopped before it started. Nothing was billed.',
      reason: AgentFailureReason.MODEL_UNAVAILABLE,
      recovery:
        'Pick a new model for this agent, workflow or default, then run it again.',
      title: 'Model retired',
    });
  });

  it('recognises the retired model stop and nothing else', () => {
    expect(
      isRetiredModelError(
        'The model Old Flux was retired. Pick a new model, then run it again.',
      ),
    ).toBe(true);
    expect(isRetiredModelError('HTTP 404')).toBe(false);
    expect(isRetiredModelError(null)).toBe(false);
  });

  it('distinguishes structured provider rate limits and timeouts', () => {
    expect(formatAgentError({ source: 'provider', status: 429 }).reason).toBe(
      AgentFailureReason.RATE_LIMITED,
    );
    expect(formatAgentError({ source: 'provider', status: 408 }).reason).toBe(
      AgentFailureReason.TIMEOUT,
    );
  });

  it('excludes arbitrary raw details from externally delivered messages', () => {
    const message = formatAgentFailureMessage(
      'Internal failure password=private-value',
    );
    expect(message).toContain('Run failed');
    expect(message).toContain('inspect the failing step');
    expect(message).not.toMatch(/private-value|secret|password|example/);
  });

  it('includes actionable provider recovery without exposing credentials', () => {
    const message = formatAgentFailureMessage(
      'invalid api key: sk-secret-private-value',
    );
    expect(message).toContain('Provider authentication failed');
    expect(message).toContain('Verify the provider API key');
    expect(message).not.toContain('sk-secret');
  });

  const DESKTOP_FORK_FAILURE =
    "Error invoking remote method 'desktop:studio:forkThread': Error: Desktop cloud request failed: 404 Not Found";

  it('calls a fork Desktop refused a failed fork, not a failed run', () => {
    expect(formatAgentError(DESKTOP_FORK_FAILURE)).toMatchObject({
      recovery: 'The original conversation was not changed.',
      summary: 'Desktop cloud request failed: 404 Not Found',
      title: 'Fork failed',
    });
  });

  it('shows no credential in the reason of a failed fork', () => {
    expect(
      formatAgentError({
        message: 'refused Bearer abc.def-123',
        source: 'fork',
      }).summary,
    ).not.toContain('abc.def-123');
  });

  it('keeps a notice about something that never ran when a thread reloads', () => {
    const unsent = serializeAgentError({
      message: 'Offline',
      source: 'unsent',
    });
    expect(resolveReloadedAgentError(unsent, null)).toBe(unsent);
    expect(resolveReloadedAgentError(DESKTOP_FORK_FAILURE, null)).toBe(
      DESKTOP_FORK_FAILURE,
    );
    expect(resolveReloadedAgentError(unsent, 'Run stopped')).toBe(
      'Run stopped',
    );
    expect(resolveReloadedAgentError('Old run failure', null)).toBeNull();
  });

  it('removes bearer tokens and provider key shapes from the shown detail', () => {
    const { detail } = formatAgentError(
      'Odd upstream failure: Authorization Bearer abc.def-123 and key ghp_1234567890abcdef',
    );
    expect(detail).toContain('Odd upstream failure');
    expect(detail).not.toContain('abc.def-123');
    expect(detail).not.toContain('ghp_1234567890abcdef');
  });
});
