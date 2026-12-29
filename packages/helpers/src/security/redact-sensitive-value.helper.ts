import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
export const REDACTED_VALUE = '[REDACTED]';

const SENSITIVE_KEY_PATTERN =
  /(^|[_-])(access[_-]?token|api[_-]?key|authorization|bearer|client[_-]?secret|code[_-]?verifier|cookie|credential|install[_-]?key|id[_-]?token|oauth[_-]?state|password|private[_-]?key|refresh[_-]?token|secret|session|token)([_-]|$)/i;

const SENSITIVE_CAMEL_CASE_KEY_PATTERN =
  /(authorization|cookie|credential|installKey|password|secret|token|privateKey|apiKey|codeVerifier|oauthState|authorizationCode)(hash|encrypted|ciphertext|value)?$/i;

const SENSITIVE_QUERY_PARAM_PATTERN =
  /([?&][^=&#]*(?:access[_-]?token|api[_-]?key|client[_-]?secret|credential|install[_-]?key|id[_-]?token|password|refresh[_-]?token|secret|session|token)[^=&#]*=)[^&#]*/gi;

// `code` and `state` are too common as key names (error codes, execution
// states) to redact by key, so they are matched by exact parameter name here
// and as a pair in `isOAuthCallbackPayload` below.
const OAUTH_QUERY_PARAM_PATTERN =
  /([?&](?:code|auth[_-]?code|state|oauth[_-]?state|code[_-]?verifier)=)[^&#\s]*/gi;

const INLINE_SECRET_PATTERN =
  /\b((?:access[_-]?token|api[_-]?key|authorization|client[_-]?secret|credential|install[_-]?key|id[_-]?token|password|private[_-]?key|refresh[_-]?token|secret|session|token)\s*[:=]\s*)["']?[^\s,&"'#]+/gi;

interface TokenShape {
  name: string;
  pattern: RegExp;
  // `$1` keeps the part of the match that is not secret (a scheme, a path).
  replacement: string;
}

/**
 * Every secret that has a fixed shape, in one table. A token that is logged,
 * returned in an error or shown in a message is found by its shape, whatever
 * key it sits under. This is the only place a token regex belongs: the
 * `ts-no-token-regex-outside-redactor` ast-grep rule fails a new one elsewhere,
 * so add the shape here and call `redactTokenShapes`.
 */
const TOKEN_SHAPES: readonly TokenShape[] = [
  {
    name: 'bearer-token',
    pattern: /\b(Bearer)\s+[A-Za-z0-9._~+/=-]+/gi,
    replacement: `$1 ${REDACTED_VALUE}`,
  },
  {
    // `Basic` is also an ordinary word ("Basic plan"), so only a value that
    // sits under an authorization header or key is a credential.
    name: 'basic-authorization',
    pattern: /(\bauthorization["']?\s*[:=]\s*["']?Basic\s+)[A-Za-z0-9+/]+=*/gi,
    replacement: `$1${REDACTED_VALUE}`,
  },
  {
    // Discord `/webhooks/<id>/<token>`: the secret rides in the URL path, so a
    // logged request URL leaks it.
    name: 'discord-webhook-path',
    pattern: /(\/webhooks\/\d+\/)[\w-]+/gi,
    replacement: `$1${REDACTED_VALUE}`,
  },
  {
    // Telegram `/bot<id>:<token>/<method>`.
    name: 'telegram-bot-path',
    pattern: /(\/bot)\d+:[\w-]+/gi,
    replacement: `$1${REDACTED_VALUE}`,
  },
  {
    // Our own API routes that take a key in the path: whoever holds the URL
    // can open the order, the email or the preview. `preview` and `resend` are
    // routes, not keys.
    name: 'api-key-in-path',
    pattern:
      /(\/(?:email-media|email-performance\/click|public\/events\/(?:checkout-sessions|films|orders)|public\/newsletter\/(?:c|confirm|unsubscribe)|public\/previews|public\/youtube-clipper)\/)(?!(?:preview|resend)(?:[/?#\s]|$))[^/?#\s"'<>]+/gi,
    replacement: `$1${REDACTED_VALUE}`,
  },
  {
    // The address of a workflow webhook. It starts the workflow on its own
    // when the workflow asks for no other secret.
    name: 'workflow-webhook-id',
    pattern: /\bwh_[A-Za-z0-9_-]{22}(?![A-Za-z0-9_-])/g,
    replacement: `wh_${REDACTED_VALUE}`,
  },
  {
    name: 'telegram-bot-token',
    pattern: /\b\d{6,}:[A-Za-z0-9_-]{20,}\b/g,
    replacement: REDACTED_VALUE,
  },
  {
    name: 'provider-api-key',
    pattern:
      /\b(?:sk[-_](?:proj-)?[A-Za-z0-9_-]{10,}|gh[pousr]_[A-Za-z0-9_]{10,})\b/g,
    replacement: REDACTED_VALUE,
  },
  {
    name: 'github-fine-grained-token',
    pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
    replacement: REDACTED_VALUE,
  },
  {
    name: 'aws-access-key-id',
    pattern: /\bAKIA[0-9A-Z]{16}\b/g,
    replacement: REDACTED_VALUE,
  },
];

/** Redact the secrets that have a fixed shape and leave the rest of the text. */
export function redactTokenShapes(value: string): string {
  return TOKEN_SHAPES.reduce(
    (text, { pattern, replacement }) => text.replace(pattern, replacement),
    value,
  );
}

const PRIVATE_KEY_BEGIN_PREFIX = '-----BEGIN ';
const PRIVATE_KEY_END_PREFIX = '-----END ';
const PRIVATE_KEY_MARKER_SUFFIX = 'PRIVATE KEY-----';

function isSensitiveKey(key: string): boolean {
  return (
    SENSITIVE_KEY_PATTERN.test(key) ||
    SENSITIVE_CAMEL_CASE_KEY_PATTERN.test(key)
  );
}

// An OAuth callback payload carries the authorization `code` and the `state`
// together. Either alone is ambiguous (error code, execution state), so only
// the pair is treated as a credential.
function isOAuthCallbackPayload(source: Record<string, unknown>): boolean {
  return typeof source.code === 'string' && typeof source.state === 'string';
}

function isPrivateKeyMarkerCharacter(character: string): boolean {
  const code = character.charCodeAt(0);
  return (code >= 65 && code <= 90) || character === ' ';
}

function findPrivateKeyMarkerEnd(
  value: string,
  start: number,
  prefix: string,
): number {
  if (!value.startsWith(prefix, start)) {
    return -1;
  }

  let cursor = start + prefix.length;
  while (cursor < value.length) {
    if (value.startsWith(PRIVATE_KEY_MARKER_SUFFIX, cursor)) {
      return cursor + PRIVATE_KEY_MARKER_SUFFIX.length;
    }

    if (!isPrivateKeyMarkerCharacter(value[cursor])) {
      return -1;
    }

    cursor += 1;
  }

  return -1;
}

type PrivateKeyScanState = {
  blockStart: number;
  copyStart: number;
  cursor: number;
};

function findNextPrivateKeyMarker(
  value: string,
  cursor: number,
  prefix: string,
): { candidate: number; markerEnd: number } | undefined {
  const candidate = value.indexOf(prefix, cursor);
  if (candidate < 0) {
    return undefined;
  }

  return {
    candidate,
    markerEnd: findPrivateKeyMarkerEnd(value, candidate, prefix),
  };
}

function consumeBeginMarker(
  value: string,
  state: PrivateKeyScanState,
  output: string[],
): PrivateKeyScanState | undefined {
  const marker = findNextPrivateKeyMarker(
    value,
    state.cursor,
    PRIVATE_KEY_BEGIN_PREFIX,
  );
  if (!marker) {
    return undefined;
  }

  if (marker.markerEnd < 0) {
    return { ...state, cursor: marker.candidate + 1 };
  }

  output.push(value.slice(state.copyStart, marker.candidate));
  return {
    blockStart: marker.candidate,
    copyStart: state.copyStart,
    cursor: marker.markerEnd,
  };
}

function consumeEndMarker(
  value: string,
  state: PrivateKeyScanState,
): PrivateKeyScanState | undefined {
  const marker = findNextPrivateKeyMarker(
    value,
    state.cursor,
    PRIVATE_KEY_END_PREFIX,
  );
  if (!marker) {
    return undefined;
  }

  if (marker.markerEnd < 0) {
    return { ...state, cursor: marker.candidate + 1 };
  }

  return {
    blockStart: -1,
    copyStart: marker.markerEnd,
    cursor: marker.markerEnd,
  };
}

function advancePrivateKeyScan(
  value: string,
  state: PrivateKeyScanState,
  output: string[],
): PrivateKeyScanState | undefined {
  if (state.blockStart < 0) {
    return consumeBeginMarker(value, state, output);
  }

  const next = consumeEndMarker(value, state);
  if (next && next.blockStart < 0 && state.blockStart >= 0) {
    output.push(REDACTED_VALUE);
  }
  return next;
}

function redactPrivateKeyBlocks(value: string): string {
  const output: string[] = [];
  let state: PrivateKeyScanState = {
    blockStart: -1,
    copyStart: 0,
    cursor: 0,
  };

  while (state.cursor < value.length) {
    const next = advancePrivateKeyScan(value, state, output);
    if (!next) {
      break;
    }
    state = next;
  }

  const remainderStart =
    state.blockStart >= 0 ? state.blockStart : state.copyStart;
  output.push(value.slice(remainderStart));
  return output.join('');
}

export function redactSensitiveString(value: string): string {
  return redactTokenShapes(
    redactPrivateKeyBlocks(value)
      .replace(SENSITIVE_QUERY_PARAM_PATTERN, `$1${REDACTED_VALUE}`)
      .replace(OAUTH_QUERY_PARAM_PATTERN, `$1${REDACTED_VALUE}`),
  ).replace(INLINE_SECRET_PATTERN, `$1${REDACTED_VALUE}`);
}

export const REDACTION_MAX_DEPTH = 12;
export const REDACTED_TRUNCATED_VALUE = '[TRUNCATED]';
export const REDACTED_CIRCULAR_VALUE = '[CIRCULAR]';
export const REDACTED_UNSERIALIZABLE_VALUE = '[UNSERIALIZABLE]';

function readProperty(source: object, key: string): unknown {
  try {
    return (source as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

function pickDefined(source: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(source).filter(([, entry]) => entry !== undefined),
  );
}

// Errors carry non-enumerable message/stack, and Axios-style errors hold
// sockets and request objects that are huge and circular. Keep only the
// diagnostic fields and never traverse the rest.
function summarizeError(error: Error): Record<string, unknown> {
  const summary: Record<string, unknown> = {
    code: readProperty(error, 'code'),
    message: error.message,
    name: error.name,
    stack: error.stack,
    status: readProperty(error, 'status'),
  };

  const response = readProperty(error, 'response');
  if (response !== null && typeof response === 'object') {
    summary.response = pickDefined({
      data: readProperty(response, 'data'),
      status: readProperty(response, 'status'),
    });
  }

  const config = readProperty(error, 'config');
  if (config !== null && typeof config === 'object') {
    summary.request = pickDefined({
      method: readProperty(config, 'method'),
      url: readProperty(config, 'url'),
    });
  }

  return pickDefined(summary);
}

function redactNode(
  value: unknown,
  depth: number,
  ancestors: WeakSet<object>,
): unknown {
  if (typeof value === 'string') {
    return redactSensitiveString(value);
  }

  if (value === null || typeof value !== 'object') {
    return value;
  }

  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    return `[Binary ${value.byteLength} bytes]`;
  }

  if (value instanceof Date) {
    return value;
  }

  if (ancestors.has(value)) {
    return REDACTED_CIRCULAR_VALUE;
  }

  if (depth >= REDACTION_MAX_DEPTH) {
    return REDACTED_TRUNCATED_VALUE;
  }

  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => redactNode(item, depth + 1, ancestors));
    }

    const source = value instanceof Error ? summarizeError(value) : value;
    if (!isRecord(source)) {
      return REDACTED_UNSERIALIZABLE_VALUE;
    }

    const oauthCallback = isOAuthCallbackPayload(source);
    return Object.fromEntries(
      Object.entries(source).map(([key, entry]) => [
        key,
        isSensitiveKey(key) ||
        (oauthCallback && (key === 'code' || key === 'state'))
          ? REDACTED_VALUE
          : redactNode(entry, depth + 1, ancestors),
      ]),
    );
  } finally {
    ancestors.delete(value);
  }
}

/**
 * Total: never throws, bounded depth, cycle-safe. Values deeper than
 * REDACTION_MAX_DEPTH are replaced with a marker; circular references become
 * a marker; Errors are reduced to diagnostic fields; binary data is summarized.
 */
export function redactSensitiveValue(value: unknown): unknown {
  try {
    return redactNode(value, 0, new WeakSet<object>());
  } catch {
    return REDACTED_UNSERIALIZABLE_VALUE;
  }
}
