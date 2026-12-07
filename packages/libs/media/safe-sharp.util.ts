import sharp, { type Sharp, type SharpOptions } from 'sharp';

/**
 * Largest decoded image (width x height) read from bytes that came from a
 * user, a download or a provider. Callers that know a tighter bound pass their
 * own `limitInputPixels`.
 */
const SAFE_SHARP_MAX_INPUT_PIXELS = 100_000_000;

/**
 * libvips loaders the product reads. Everything else is blocked at process
 * start so a crafted file cannot reach a decoder nobody reviewed. SVG is
 * allowed from a buffer only: a buffer has no directory to resolve linked
 * files against, a path does.
 */
const ALLOWED_LOADERS = [
  'VipsForeignLoadJpeg',
  'VipsForeignLoadPng',
  'VipsForeignLoadWebp',
  'VipsForeignLoadNsgif',
  'VipsForeignLoadHeif',
  'VipsForeignLoadTiff',
  'VipsForeignLoadSvgBuffer',
] as const;

let loadersRestricted = false;

/** Idempotent. Called at service start and again before every decode. */
export function restrictSharpLoaders(): void {
  if (loadersRestricted) {
    return;
  }
  loadersRestricted = true;

  if (typeof sharp.block === 'function') {
    sharp.block({ operation: ['VipsForeignLoad'] });
  }
  if (typeof sharp.unblock === 'function') {
    sharp.unblock({ operation: [...ALLOWED_LOADERS] });
  }
}

function isByteInput(input: unknown): input is Buffer | Uint8Array | string {
  return (
    typeof input === 'string' ||
    Buffer.isBuffer(input) ||
    input instanceof Uint8Array
  );
}

/**
 * The one way to open an image from bytes or a file in this codebase. Sets a
 * pixel ceiling and `failOn` unless the caller passes its own, and keeps the
 * loader allow-list in force.
 */
export function safeSharp(
  input?: Parameters<typeof sharp>[0],
  options: SharpOptions = {},
): Sharp {
  restrictSharpLoaders();

  // Generated canvases (`create`, `text`) and multi-input forms decode nothing.
  if (input === undefined || !isByteInput(input)) {
    return options && Object.keys(options).length > 0
      ? sharp(input, options)
      : sharp(input);
  }

  return sharp(input, {
    failOn: 'warning',
    limitInputPixels: SAFE_SHARP_MAX_INPUT_PIXELS,
    ...options,
  });
}
