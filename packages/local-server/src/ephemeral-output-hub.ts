export interface EphemeralOutputChunk {
  readonly seq: number;
  readonly stream: 'stderr' | 'stdout';
  readonly text: string;
  readonly timestamp: string;
}

type OutputListener = (chunk: EphemeralOutputChunk) => void;

const DEFAULT_MAX_CHUNKS_PER_TURN = 200;
const DEFAULT_MAX_CHUNK_BYTES = 16_384;

/**
 * In-memory ring-buffered pub/sub stream for high-volume tool output (such as
 * ffmpeg or Remotion render logs). Keeps noisy output completely outside the
 * durable SQLite event store so active threads remain fast and bounded.
 */
export class EphemeralOutputHub {
  private readonly buffers = new Map<string, EphemeralOutputChunk[]>();
  private readonly listeners = new Map<string, Set<OutputListener>>();
  private readonly maxChunkBytes: number;
  private readonly maxChunksPerTurn: number;
  private readonly now: () => Date;
  private readonly seqByTurn = new Map<string, number>();

  constructor(options?: {
    maxChunkBytes?: number;
    maxChunksPerTurn?: number;
    now?: () => Date;
  }) {
    this.maxChunksPerTurn =
      options?.maxChunksPerTurn ?? DEFAULT_MAX_CHUNKS_PER_TURN;
    this.maxChunkBytes = options?.maxChunkBytes ?? DEFAULT_MAX_CHUNK_BYTES;
    this.now = options?.now ?? (() => new Date());
  }

  append(
    turnId: string,
    text: string,
    stream: 'stderr' | 'stdout' = 'stdout',
  ): EphemeralOutputChunk {
    const truncated =
      Buffer.byteLength(text, 'utf8') > this.maxChunkBytes
        ? text.slice(0, this.maxChunkBytes)
        : text;
    const seq = (this.seqByTurn.get(turnId) ?? 0) + 1;
    this.seqByTurn.set(turnId, seq);

    const chunk: EphemeralOutputChunk = {
      seq,
      stream,
      text: truncated,
      timestamp: this.now().toISOString(),
    };

    let ring = this.buffers.get(turnId);
    if (!ring) {
      ring = [];
      this.buffers.set(turnId, ring);
    }
    ring.push(chunk);
    if (ring.length > this.maxChunksPerTurn) {
      ring.splice(0, ring.length - this.maxChunksPerTurn);
    }

    const subscribers = this.listeners.get(turnId);
    if (subscribers) {
      for (const listener of subscribers) {
        listener(chunk);
      }
    }

    return chunk;
  }

  getBuffered(turnId: string): EphemeralOutputChunk[] {
    return [...(this.buffers.get(turnId) ?? [])];
  }

  subscribe(turnId: string, listener: OutputListener): () => void {
    let set = this.listeners.get(turnId);
    if (!set) {
      set = new Set();
      this.listeners.set(turnId, set);
    }
    set.add(listener);

    return () => {
      const current = this.listeners.get(turnId);
      if (!current) {
        return;
      }
      current.delete(listener);
      if (current.size === 0) {
        this.listeners.delete(turnId);
      }
    };
  }

  clear(turnId: string): void {
    this.buffers.delete(turnId);
    this.listeners.delete(turnId);
    this.seqByTurn.delete(turnId);
  }

  clearAll(): void {
    this.buffers.clear();
    this.listeners.clear();
    this.seqByTurn.clear();
  }
}
