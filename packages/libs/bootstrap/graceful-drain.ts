import type { Server } from 'node:http';
import process from 'node:process';

/**
 * Closable Nest application surface used during SIGTERM/SIGINT drain.
 * Keep this structural so files (HTTP Nest app) and workers-style
 * application contexts can share the same helper.
 */
export interface DrainableApplication {
  close(): Promise<void>;
}

export interface DrainLogger {
  error(message: string, trace?: string | Error | unknown): void;
  warn(message: string): void;
}

export interface RegisterGracefulDrainOptions {
  app: DrainableApplication;
  /**
   * How long open requests may take to finish before their connections are
   * dropped and the app is closed. Without it the drain waits for every
   * connection, so a stream that never ends holds it until the SIGKILL.
   */
  httpDrainTimeoutMs?: number;
  httpServer: Pick<Server, 'close' | 'closeAllConnections'>;
  logger: DrainLogger;
  serviceName: string;
}

/**
 * Drain bound for services on the 30 s ECS stopTimeout: it leaves 20 s for the
 * Nest destroy hooks.
 */
export const HTTP_DRAIN_TIMEOUT_MS = 10_000;

export interface DrainHttpApplicationOptions
  extends RegisterGracefulDrainOptions {
  signal: string;
}

let isDraining = false;

/**
 * True once this process has started to shut down. A connection that closes
 * from then on may be the drain's own doing, so it says nothing about what the
 * client wants.
 */
export function isShutdownDraining(): boolean {
  return isDraining;
}

function isHttpServerAlreadyClosed(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'ERR_SERVER_NOT_RUNNING'
  );
}

function closeHttpServer(
  httpServer: Pick<Server, 'close' | 'closeAllConnections'>,
  timeoutMs: number | undefined,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    // Resolve without waiting for the close callback: an upgraded (WebSocket)
    // connection keeps the server open until `app.close()` disconnects it.
    const deadline =
      timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            httpServer.closeAllConnections();
            resolve();
          }, timeoutMs);

    try {
      httpServer.close((error) => {
        clearTimeout(deadline);
        if (!error || isHttpServerAlreadyClosed(error)) {
          resolve();
          return;
        }

        reject(error);
      });
    } catch (error: unknown) {
      clearTimeout(deadline);
      if (isHttpServerAlreadyClosed(error)) {
        resolve();
        return;
      }

      reject(error);
    }
  });
}

/**
 * Drain an HTTP Nest service:
 * SIGTERM/SIGINT → close HTTP → `app.close()` (Nest destroy hooks) → exit.
 *
 * This must be the only signal path. Do not add `app.enableShutdownHooks()`:
 * it destroys providers as soon as the signal arrives, while requests are still
 * in flight.
 */
export async function drainHttpApplication(
  options: DrainHttpApplicationOptions,
): Promise<void> {
  const { app, httpDrainTimeoutMs, httpServer, logger, serviceName, signal } =
    options;

  isDraining = true;
  logger.warn(`Received ${signal}, shutting down ${serviceName} gracefully`);

  try {
    await closeHttpServer(httpServer, httpDrainTimeoutMs);
    await app.close();
    process.exit(0);
  } catch (error: unknown) {
    logger.error(
      `Failed to shut down ${serviceName} gracefully`,
      error instanceof Error ? error : String(error),
    );
    process.exit(1);
  }
}

export function registerGracefulDrain(
  options: RegisterGracefulDrainOptions,
): void {
  let hasStarted = false;
  const shutdown = (signal: string) => {
    if (hasStarted) {
      return;
    }
    hasStarted = true;
    void drainHttpApplication({ ...options, signal });
  };

  process.once('SIGTERM', () => {
    shutdown('SIGTERM');
  });

  process.once('SIGINT', () => {
    shutdown('SIGINT');
  });
}
