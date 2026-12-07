import sharp, { type Sharp, type SharpInput, type SharpOptions } from 'sharp';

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

/** Idempotent. Called before every decode by `safeSharp`. */
function restrictSharpLoaders(): void {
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
 * Applies the product defaults to a decode. A caller may ask for a tighter
 * pixel limit, never a looser one, and may not switch the limit off.
 */
function decodeOptions(options: SharpOptions): SharpOptions {
  const requested = options.limitInputPixels;
  const limitInputPixels =
    typeof requested === 'number' && requested > 0
      ? Math.min(requested, SAFE_SHARP_MAX_INPUT_PIXELS)
      : SAFE_SHARP_MAX_INPUT_PIXELS;

  return { failOn: 'warning', ...options, limitInputPixels };
}

/**
 * The one way to open an image from bytes or a file in this codebase. Sets a
 * pixel ceiling and `failOn` unless the caller passes its own, and keeps the
 * loader allow-list in force.
 */
export function safeSharp(options?: SharpOptions): Sharp;
export function safeSharp(
  input: SharpInput | SharpInput[],
  options?: SharpOptions,
): Sharp;
export function safeSharp(
  input?: SharpInput | SharpInput[] | SharpOptions,
  options: SharpOptions = {},
): Sharp {
  restrictSharpLoaders();

  if (isByteInput(input) || Array.isArray(input)) {
    return sharp(input, decodeOptions(options));
  }

  // A generated canvas (`create`, `text`) decodes nothing from bytes the
  // caller supplied.
  const passthrough = input as SharpInput | SharpOptions | undefined;
  return Object.keys(options).length > 0
    ? sharp(passthrough as SharpInput, options)
    : sharp(passthrough as SharpInput);
}
