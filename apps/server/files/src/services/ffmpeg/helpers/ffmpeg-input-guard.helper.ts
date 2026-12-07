import { open } from 'node:fs/promises';

/** Bytes read from the start of an input to recognise a text container. */
const SNIFF_BYTES = 1024;

const URL_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:/i;
const WINDOWS_DRIVE_PATTERN = /^[a-z]:[\\/]/i;

/**
 * Text containers that make ffmpeg or ffprobe open other locations named
 * inside the file (HLS and DASH playlists, concat lists, Smooth Streaming
 * manifests). A product input is always a media file, never one of these.
 */
const REFERENCING_CONTAINER_PATTERNS: readonly RegExp[] = [
  /^\s*#EXTM3U/i,
  /^\s*ffconcat\s+version/i,
  /<MPD[\s>]/,
  /<SmoothStreamingMedia[\s>]/,
  /#EXT-X-/,
];

/** Demuxers the product selects itself for a file it wrote. */
const SELF_WRITTEN_FORMATS = new Set(['concat', 'lavfi']);

function isLocalPath(value: string): boolean {
  // `C:\video.mp4` has a one-letter "scheme"; real schemes are longer.
  return !URL_SCHEME_PATTERN.test(value) || WINDOWS_DRIVE_PATTERN.test(value);
}

interface LocalInput {
  /** Index of the `-i` flag. */
  flagIndex: number;
  /** Index where this input's own options begin (after the previous input). */
  optionsStart: number;
}

/** The local `-i` inputs that should be read as plain media files. */
function findLocalInputs(args: readonly string[]): LocalInput[] {
  const inputs: LocalInput[] = [];
  let optionsStart = 0;

  args.forEach((arg, flagIndex) => {
    if (arg !== '-i') {
      return;
    }
    const value = args[flagIndex + 1];
    const ownOptions = args.slice(optionsStart, flagIndex);
    const selfWritten = ownOptions.some(
      (option, offset) =>
        option === '-f' &&
        SELF_WRITTEN_FORMATS.has(ownOptions[offset + 1] ?? ''),
    );

    if (value !== undefined && isLocalPath(value) && !selfWritten) {
      inputs.push({ flagIndex, optionsStart });
    }
    optionsStart = flagIndex + 2;
  });

  return inputs;
}

/**
 * Adds `-protocol_whitelist file` before each local input that does not carry
 * one, so a file cannot make ffmpeg open a network location or another
 * protocol. Inputs the product writes itself (`-f concat`, `-f lavfi`) and
 * remote inputs are left as they are.
 */
export function hardenFfmpegArgs(args: readonly string[]): string[] {
  const hardened = [...args];

  // Insert from the end so earlier indexes stay valid.
  for (const { flagIndex, optionsStart } of findLocalInputs(args).reverse()) {
    const alreadySet = args
      .slice(optionsStart, flagIndex)
      .includes('-protocol_whitelist');
    if (!alreadySet) {
      hardened.splice(flagIndex, 0, '-protocol_whitelist', 'file');
    }
  }

  return hardened;
}

/** True when the first bytes of a file name other locations to open. */
export function isReferencingContainer(header: Buffer): boolean {
  const text = header.toString('latin1');
  return REFERENCING_CONTAINER_PATTERNS.some((pattern) => pattern.test(text));
}

/** Throws when a local input is a playlist, manifest or concat list. */
export async function assertPlainMediaInputs(
  args: readonly string[],
): Promise<void> {
  for (const { flagIndex } of findLocalInputs(args)) {
    const inputPath = args[flagIndex + 1];
    if (inputPath === undefined) {
      continue;
    }

    let header: Buffer;
    try {
      const handle = await open(inputPath, 'r');
      try {
        const buffer = Buffer.alloc(SNIFF_BYTES);
        const { bytesRead } = await handle.read(buffer, 0, SNIFF_BYTES, 0);
        header = buffer.subarray(0, bytesRead);
      } finally {
        await handle.close();
      }
    } catch {
      // A missing or unreadable file is reported by ffmpeg itself.
      continue;
    }

    if (isReferencingContainer(header)) {
      throw new Error('Input is a playlist or manifest, not a media file');
    }
  }
}

/** Checks local inputs, then returns the arguments with the whitelist added. */
export async function guardFfmpegArgs(
  args: readonly string[],
): Promise<string[]> {
  await assertPlainMediaInputs(args);
  return hardenFfmpegArgs(args);
}

/** ffprobe takes its input as the last argument and has no `-i`. */
export async function guardFfprobeArgs(
  args: readonly string[],
  inputPath: string,
): Promise<string[]> {
  await assertPlainMediaInputs(['-i', inputPath]);
  return ['-protocol_whitelist', 'file', ...args, inputPath];
}
