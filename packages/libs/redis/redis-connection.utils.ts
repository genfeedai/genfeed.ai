import Redis from 'ioredis';

const URL_SCHEME_PREFIX_PATTERN = /^.*:\/\//;

/**
 * Shared Redis connection config utilities.
 * Single source of truth for TLS — derived from BOTH REDIS_TLS env var AND URL scheme.
 *
 * Single client stack — ioredis (also used by BullMQ under the hood):
 * - ioredis: tls = {} (empty object enables TLS)
 *
 * Workload isolation (#1186): the four independent Redis consumers — BullMQ
 * queues, HTTP response cache, Better Auth rate limiting, and the socket.io
 * fan-out adapter — resolve their connection through {@link RedisWorkload} so
 * load on one cannot contend for the same logical database / command throughput
 * as the others. Each workload defaults to a distinct logical database on the
 * base `REDIS_URL`, and can be pointed at a fully separate instance later via a
 * per-workload `REDIS_<WORKLOAD>_URL` override — no coordinated multi-service
 * deploy required, since every override falls back to the shared base config.
 */

/**
 * The four independent Redis consumers that must not contend for the same
 * connection/command throughput. `DEFAULT` is the shared application pub/sub bus
 * (integration events, websocket delivery) whose publisher/subscriber pairing is
 * matched across services — it stays on the base connection (logical DB 0).
 */
export enum RedisWorkload {
  CACHE = 'CACHE',
  DEFAULT = 'DEFAULT',
  QUEUE = 'QUEUE',
  RATE_LIMIT = 'RATELIMIT',
  SOCKET = 'SOCKET',
}

/**
 * Default logical database index per workload. Queues stay on DB 0 so in-flight
 * jobs are preserved and every queue-touching service (api/workers/files/clipper)
 * agrees on the same namespace without coordination; the other workloads move to
 * dedicated indices so a spike or flush on one cannot evict/starve another.
 */
const WORKLOAD_DEFAULT_DB: Record<RedisWorkload, number> = {
  [RedisWorkload.DEFAULT]: 0,
  [RedisWorkload.QUEUE]: 0,
  [RedisWorkload.CACHE]: 1,
  [RedisWorkload.RATE_LIMIT]: 2,
  [RedisWorkload.SOCKET]: 3,
};

export interface ParsedRedisConfig {
  /**
   * Logical Redis database index. Omitted for the base/default connection so
   * ioredis uses its own default (DB 0); set explicitly for isolated workloads.
   */
  db?: number;
  host: string;
  password?: string;
  port: number;
  tls: boolean;
  url: string;
}

/** ioredis retryStrategy return type: ms delay to retry, or non-number to stop retrying. */
export type IoRedisRetryStrategy = (retries: number) => number | null;

export interface IoRedisConnectionOptions {
  connectTimeout?: number;
  /**
   * ioredis queues commands while disconnected by default. Pass `false` for a
   * client whose callers fail open, so they get an error at once instead of
   * waiting for the reconnect.
   */
  enableOfflineQueue?: boolean;
  /** Defaults to true — caller must invoke `.connect()` explicitly (matches prior node-redis usage). */
  lazyConnect?: boolean;
  retryStrategy?: IoRedisRetryStrategy;
}

/**
 * BullMQ connections have different availability contracts by process role.
 * Producers should surface Redis outages promptly; production workers should
 * wait for Redis to recover so their blocking connections resume without a
 * process redeploy.
 */
export enum BullMQConnectionProfile {
  PRODUCER = 'producer',
  WORKER = 'worker',
}

export interface BullMQWorkerEnvironment {
  isProduction: boolean;
  isStaging: boolean;
}

const BULLMQ_WORKER_MIN_RETRY_DELAY_MS = 1_000;
const BULLMQ_WORKER_MAX_RETRY_DELAY_MS = 20_000;

/** Match BullMQ's production recommendation: retry forever, with capped backoff. */
const bullMQWorkerRetryStrategy: IoRedisRetryStrategy = (retries: number) => {
  return Math.max(
    Math.min(Math.exp(retries), BULLMQ_WORKER_MAX_RETRY_DELAY_MS),
    BULLMQ_WORKER_MIN_RETRY_DELAY_MS,
  );
};

const RECONNECT_MIN_DELAY_MS = 100;
const RECONNECT_MAX_DELAY_MS = 30_000;

/**
 * Reconnect delay for a client that must outlive a Redis failover or engine
 * patch. ioredis treats a non-number as "stop", which parks the client at
 * `status: 'end'` for the life of the process: every later command fails with
 * "Connection is closed" until the process restarts.
 */
export const redisReconnectBackoff: IoRedisRetryStrategy = (retries) =>
  Math.min(RECONNECT_MIN_DELAY_MS * 2 ** retries, RECONNECT_MAX_DELAY_MS);

/**
 * Staging mirrors production so the Redis-restart recovery path can be verified
 * before release. Development and test stay fail-fast for quick local feedback.
 */
export function resolveBullMQWorkerConnectionProfile(
  environment: BullMQWorkerEnvironment,
): BullMQConnectionProfile {
  return environment.isProduction || environment.isStaging
    ? BullMQConnectionProfile.WORKER
    : BullMQConnectionProfile.PRODUCER;
}

/**
 * Parse Redis connection from config service.
 * TLS is enabled if EITHER:
 * - REDIS_TLS env var is true (boolean from Joi)
 * - REDIS_URL starts with rediss:// (TLS scheme)
 */
export function parseRedisConnection(configService: {
  get: (key: string) => string | boolean | number | undefined;
}): ParsedRedisConfig {
  const redisUrl =
    (configService.get('REDIS_URL') as string) || 'redis://localhost:6379';
  const redisTls = configService.get('REDIS_TLS');
  const redisPassword = configService.get('REDIS_PASSWORD') as
    | string
    | undefined;

  // TLS from env var (Joi boolean) OR URL scheme
  const tlsFromUrl = redisUrl.startsWith('rediss://');
  const tls = Boolean(redisTls) || tlsFromUrl;

  let host = 'localhost';
  let port = 6379;
  let password: string | undefined;

  try {
    const parsed = new URL(redisUrl);
    host = parsed.hostname || host;
    port = parsed.port ? Number(parsed.port) : port;
    password = parsed.password || redisPassword;
  } catch {
    const withoutScheme =
      redisUrl.replace(URL_SCHEME_PREFIX_PATTERN, '') || 'localhost:6379';
    const [parsedHost, parsedPort] = withoutScheme.split(':');
    host = parsedHost || host;
    port = parsedPort ? Number(parsedPort) : port;
    password = redisPassword;
  }

  return {
    host,
    password: password || undefined,
    port,
    tls,
    url: redisUrl,
  };
}

/** Coerce a numeric config value; ignore absent/boolean/non-numeric values. */
function toOptionalNumber(
  value: string | boolean | number | undefined,
): number | undefined {
  if (
    value === undefined ||
    value === null ||
    value === '' ||
    typeof value === 'boolean'
  ) {
    return undefined;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * Parse the Redis connection for a specific {@link RedisWorkload}, applying its
 * isolation boundary. Resolution order for the endpoint:
 * - `REDIS_<WORKLOAD>_URL` (e.g. `REDIS_QUEUE_URL`) if set — lets prod point a
 *   workload at a fully separate instance/cluster;
 * - otherwise the shared base `REDIS_URL`.
 *
 * The logical database index resolves from `REDIS_<WORKLOAD>_DB` if set,
 * otherwise the workload's default index ({@link WORKLOAD_DEFAULT_DB}). Password
 * and TLS fall back to the base config when the per-workload URL omits them, so
 * a single injected `REDIS_PASSWORD` secret still covers every workload.
 *
 * The `DEFAULT` workload is intentionally identical to {@link parseRedisConnection}
 * (base connection, DB 0, no explicit `db`) so the shared application pub/sub bus
 * stays exactly where matched publishers/subscribers already expect it.
 */
export function parseRedisConnectionForWorkload(
  configService: {
    get: (key: string) => string | boolean | number | undefined;
  },
  workload: RedisWorkload,
): ParsedRedisConfig {
  if (workload === RedisWorkload.DEFAULT) {
    return parseRedisConnection(configService);
  }

  const overrideUrl = configService.get(`REDIS_${workload}_URL`);
  const base = parseRedisConnection({
    get: (key) => {
      // Route REDIS_URL to the per-workload override when present; every other
      // key (REDIS_PASSWORD, REDIS_TLS) still falls back to the base config.
      if (key === 'REDIS_URL' && overrideUrl) {
        return overrideUrl;
      }
      return configService.get(key);
    },
  });

  const db =
    toOptionalNumber(configService.get(`REDIS_${workload}_DB`)) ??
    WORKLOAD_DEFAULT_DB[workload];

  return { ...base, db };
}

/**
 * Build ioredis client options (for pub/sub, cache, direct clients, etc.)
 * Keep REDIS_PASSWORD separate from REDIS_URL so production can inject the
 * password as an ECS secret without placing it in a plaintext env value.
 *
 * `lazyConnect` defaults to true so callers retain explicit control over when
 * the connection is established (matching the previous node-redis
 * `createClient()` + `.connect()` two-step lifecycle).
 */
export function buildIoRedisClientOptions(
  config: ParsedRedisConfig,
  options: IoRedisConnectionOptions = {},
) {
  return {
    connectTimeout: options.connectTimeout ?? 3_000,
    ...(config.db !== undefined && { db: config.db }),
    ...(options.enableOfflineQueue !== undefined && {
      enableOfflineQueue: options.enableOfflineQueue,
    }),
    host: config.host,
    lazyConnect: options.lazyConnect ?? true,
    ...(config.password && { password: config.password }),
    port: config.port,
    ...(options.retryStrategy && { retryStrategy: options.retryStrategy }),
    ...(config.tls && { tls: {} }),
  };
}

/**
 * Build BullMQ/ioredis connection options (for queues).
 * BullMQ uses ioredis under the hood — TLS is `tls: {}`.
 *
 * The producer profile fails fast on commands: HTTP/API callers can retry and
 * must not wait indefinitely for Redis, so there is no offline queue and no
 * per-command retry. The connection itself still reconnects with a capped
 * backoff: a producer that stops retrying stays closed until the process
 * restarts, and every enqueue fails long after Redis is back.
 *
 * The worker profile follows BullMQ's production guidance. Worker blocking
 * connections require `maxRetriesPerRequest: null`; their reconnect strategy
 * keeps trying forever with a bounded delay, and the offline queue retains
 * commands until Redis returns. Consumer runtimes select this profile in
 * production and staging so a transient Redis restart does not require
 * redeployment and the recovery path can be validated before release.
 */
export function buildBullMQConnection(
  config: ParsedRedisConfig,
  profile: BullMQConnectionProfile = BullMQConnectionProfile.PRODUCER,
) {
  const isWorker = profile === BullMQConnectionProfile.WORKER;

  return {
    host: config.host,
    port: config.port,
    ...(config.db !== undefined && { db: config.db }),
    ...(config.password && { password: config.password }),
    connectTimeout: 3_000,
    enableOfflineQueue: isWorker,
    enableReadyCheck: false,
    lazyConnect: true,
    maxRetriesPerRequest: isWorker ? null : 0,
    retryStrategy: isWorker ? bullMQWorkerRetryStrategy : redisReconnectBackoff,
    skipVersionCheck: true,
    ...(config.tls && { tls: {} }),
  };
}

/**
 * Lifecycle handle for a single non-blocking `ioredis` connection shared across
 * BullMQ `Queue` producers (and worker non-blocking main connections).
 *
 * Passing a live `Redis` instance as BullMQ's `connection` causes every `Queue`
 * to share that single TCP/TLS socket (`shared: true`), while every `Worker`
 * automatically duplicates it into a dedicated blocking connection for
 * `BZPOPMIN`. Because BullMQ leaves caller-owned clients open on `queue.close()`,
 * the owner must invoke {@link close} during application shutdown.
 */
export interface SharedBullMQProducerConnection {
  readonly client: Redis;
  close(): Promise<void>;
}

/**
 * Create a single shared `ioredis` client configured for BullMQ producers.
 *
 * Uses `lazyConnect: true` so no socket opens until the first queue or worker
 * initializes. Attaches a fallback `error` listener so startup/shutdown races
 * never surface as uncaught `Unhandled 'error' event` crashes while still
 * allowing BullMQ queues and workers to observe every error via their own
 * listeners.
 */
export function createSharedBullMQProducerConnection(
  config: ParsedRedisConfig,
  profile: BullMQConnectionProfile = BullMQConnectionProfile.PRODUCER,
): SharedBullMQProducerConnection {
  const options = buildBullMQConnection(config, profile);
  const client = new Redis(options);
  const fallbackErrorHandler = (): void => {
    // BullMQ attaches its own error listeners on Queue/Worker instances;
    // keeping a fallback listener prevents uncaught EventEmitter crashes
    // before the first queue initializes or after the last queue closes.
  };
  client.on('error', fallbackErrorHandler);

  let closePromise: Promise<void> | undefined;

  return {
    client,
    close(): Promise<void> {
      if (closePromise !== undefined) {
        return closePromise;
      }

      closePromise = (async () => {
        try {
          if (client.status === 'end') {
            return;
          }
          if (client.status !== 'ready') {
            client.disconnect();
            return;
          }
          try {
            await client.quit();
          } catch {
            client.disconnect();
          }
        } finally {
          client.off('error', fallbackErrorHandler);
        }
      })();

      return closePromise;
    },
  };
}
