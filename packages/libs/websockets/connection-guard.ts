const BUDGET_WINDOW_MS = 60_000;
/** Rejection lines one address may write per window. */
const LINES_PER_ADDRESS = 3;
/** Rejection lines the whole process may write per window. */
const LINES_PER_WINDOW = 30;
const MAX_TRACKED_ADDRESSES = 5_000;

/** Sockets one address may hold open at the same time. */
export const MAX_CONNECTIONS_PER_ADDRESS = 250;

interface IHandshakeAddress {
  address?: string;
  headers: Record<string, string | string[] | undefined>;
}

/**
 * The address the load balancer saw: the last `X-Forwarded-For` entry, which
 * the balancer appends itself. Earlier entries are whatever the client sent.
 */
export function resolveSocketAddress(handshake: IHandshakeAddress): string {
  const forwarded = handshake.headers['x-forwarded-for'];
  const header = Array.isArray(forwarded) ? forwarded.at(-1) : forwarded;
  const last = header?.split(',').at(-1)?.trim();
  return (last || handshake.address || 'unknown').slice(0, 64);
}

/**
 * Bounds the log lines written for rejected connections. A rejection over
 * budget is counted, and the next line that fits carries the count.
 */
export class RejectedConnectionLogBudget {
  private windowStart = 0;
  private lines = 0;
  private suppressed = 0;
  private readonly perAddress = new Map<string, number>();

  constructor(private readonly now: () => number = Date.now) {}

  /** `write` says whether to log; `suppressed` is the count to attach. */
  admit(address: string): { write: boolean; suppressed: number } {
    const time = this.now();
    if (time - this.windowStart >= BUDGET_WINDOW_MS) {
      this.windowStart = time;
      this.lines = 0;
      this.perAddress.clear();
    }

    const forAddress = this.perAddress.get(address) ?? 0;
    const tracked = this.perAddress.has(address);
    if (
      this.lines >= LINES_PER_WINDOW ||
      forAddress >= LINES_PER_ADDRESS ||
      (!tracked && this.perAddress.size >= MAX_TRACKED_ADDRESSES)
    ) {
      this.suppressed += 1;
      return { suppressed: 0, write: false };
    }

    this.lines += 1;
    this.perAddress.set(address, forAddress + 1);
    const carried = this.suppressed;
    this.suppressed = 0;
    return { suppressed: carried, write: true };
  }
}

/** Counts open sockets per address so one address cannot hold them all. */
export class ConnectionsPerAddress {
  private readonly byAddress = new Map<string, number>();
  private readonly bySocket = new Map<string, string>();

  constructor(private readonly max: number = MAX_CONNECTIONS_PER_ADDRESS) {}

  /** False when the address is already at its cap; nothing is counted then. */
  tryAcquire(socketId: string, address: string): boolean {
    const open = this.byAddress.get(address) ?? 0;
    if (open >= this.max) {
      return false;
    }
    this.byAddress.set(address, open + 1);
    this.bySocket.set(socketId, address);
    return true;
  }

  release(socketId: string): void {
    const address = this.bySocket.get(socketId);
    if (address === undefined) {
      return;
    }
    this.bySocket.delete(socketId);
    const open = (this.byAddress.get(address) ?? 1) - 1;
    if (open <= 0) {
      this.byAddress.delete(address);
    } else {
      this.byAddress.set(address, open);
    }
  }
}

/** What a failed token check may say in a log line: a code and a name, never the error. */
export function describeTokenFailure(error: unknown): {
  errorCode?: string;
  errorName: string;
} {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? error.code
      : undefined;
  return {
    errorCode: typeof code === 'string' ? code : undefined,
    errorName: error instanceof Error ? error.name : 'UnknownError',
  };
}

export interface IConnectionRejection {
  message: string;
  detail?: Record<string, unknown>;
}

interface ISocketLike {
  id: string;
  handshake: IHandshakeAddress;
}

/**
 * Admits sockets up to a per-address cap and writes a bounded number of log
 * lines, each with the client address, for the ones that are rejected.
 */
export class ConnectionGuard {
  private readonly connections = new ConnectionsPerAddress();
  private readonly budget = new RejectedConnectionLogBudget();

  constructor(
    private readonly write: (
      message: string,
      detail: Record<string, unknown>,
    ) => void,
  ) {}

  /** The socket's address, or undefined (after a log line) when it is at the cap. */
  admit(socket: ISocketLike): string | undefined {
    const address = resolveSocketAddress(socket.handshake);
    if (this.connections.tryAcquire(socket.id, address)) {
      return address;
    }
    this.reject(address, {
      message: `Client ${socket.id} refused: too many open connections from this address`,
    });
    return undefined;
  }

  release(socketId: string): void {
    this.connections.release(socketId);
  }

  reject(address: string, rejection: IConnectionRejection): void {
    const decision = this.budget.admit(address);
    if (!decision.write) {
      return;
    }
    this.write(rejection.message, {
      ...rejection.detail,
      clientAddress: address,
      ...(decision.suppressed > 0
        ? { suppressedRejections: decision.suppressed }
        : {}),
    });
  }
}
