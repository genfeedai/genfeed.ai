import { createHash } from 'node:crypto';

const SHA256_DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;
const EVIDENCE_KEY_PATTERN = /^[a-z][a-z0-9_]{0,95}$/;

export const MAX_BYTES = 64 * 1024 * 1024;
export const MAX_DIAGNOSTICS = 8192;
export const DEADLINE_MS = 120_000;
// The Remotion version, then the revision of this protocol. The API accepts only
// its own value, so a coordinator and an API from different releases never pair.
export const RENDERER_VERSION = '4.0.530-motion.1';
export const MAX_PREVIEW_FRAMES = 8;
export const MAX_STILL_SPANS = 16;
export const MAX_MOTION_CUTS = 8;
const namePattern = /^[a-zA-Z0-9_-]{1,200}$/;
// Library media and brand fonts are staged side by side; each has its own cap.
export const MAX_SOURCE_ASSETS = 12;
export const MAX_BRAND_FONTS = 8;
export const MAX_STAGED_ASSETS = MAX_SOURCE_ASSETS + MAX_BRAND_FONTS;
export const FONT_MIME_TYPES = [
  'font/woff2',
  'font/woff',
  'font/ttf',
  'font/otf',
];
// The brand font family becomes a CSS string, so it stays a plain name.
export const FONT_FAMILY_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,99}$/u;
const FONT_STYLES = ['normal', 'italic', 'oblique'];
export function invariant(value, code) {
  if (!value) throw new Error(code);
}
function closed(value, keys) {
  invariant(
    value && typeof value === 'object' && !Array.isArray(value),
    'invalid_object',
  );
  invariant(
    Object.keys(value).every((key) => keys.includes(key)),
    'unknown_field',
  );
}
export function inputHash(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
export function encodeFrame(value, limit = MAX_BYTES) {
  const bytes = Buffer.from(JSON.stringify(value));
  invariant(bytes.length <= limit, 'frame_too_large');
  const header = Buffer.alloc(4);
  header.writeUInt32BE(bytes.length);
  return Buffer.concat([header, bytes]);
}
export function decodeFrame(bytes, limit = MAX_BYTES) {
  invariant(bytes.length >= 4, 'truncated_frame');
  const length = bytes.readUInt32BE(0);
  invariant(
    length <= limit && bytes.length === length + 4,
    'invalid_frame_length',
  );
  return JSON.parse(bytes.subarray(4).toString('utf8'));
}
export async function readFrame(stream, limit = MAX_BYTES) {
  let size = 0;
  const chunks = [];
  for await (const chunk of stream) {
    size += chunk.length;
    invariant(size <= limit + 4, 'frame_too_large');
    chunks.push(chunk);
  }
  return decodeFrame(Buffer.concat(chunks), limit);
}
export function decodeBytes(value) {
  invariant(
    typeof value === 'string' && value.length <= Math.ceil(MAX_BYTES / 3) * 4,
    'invalid_base64',
  );
  // Node skips characters that are not base64, so the bytes must encode back to
  // the same text. A pattern over the whole text overflows the stack at 4 MB.
  const bytes = Buffer.from(value, 'base64');
  invariant(bytes.toString('base64') === value, 'invalid_base64');
  invariant(bytes.length <= MAX_BYTES, 'media_too_large');
  return bytes;
}
export function validateSettings(settings) {
  closed(settings, ['width', 'height', 'fps', 'durationFrames']);
  for (const dimension of [settings.width, settings.height])
    invariant(
      Number.isInteger(dimension) &&
        dimension >= 256 &&
        dimension <= 1920 &&
        dimension % 2 === 0,
      'invalid_dimension',
    );
  invariant(settings.width * settings.height <= 1920 * 1080, 'pixel_limit');
  invariant([24, 30].includes(settings.fps), 'invalid_fps');
  invariant(
    Number.isInteger(settings.durationFrames) &&
      settings.durationFrames >= 1 &&
      settings.durationFrames <= 900 &&
      settings.durationFrames / settings.fps <= 30,
    'invalid_duration',
  );
  return settings;
}
export function validateInput(input) {
  closed(input, [
    'id',
    'sourceCode',
    'settings',
    'props',
    'assets',
    'outputs',
    'mode',
  ]);
  invariant(namePattern.test(input.id), 'invalid_id');
  invariant(
    typeof input.sourceCode === 'string' &&
      input.sourceCode.trim() &&
      Buffer.byteLength(input.sourceCode) <= 256 * 1024,
    'invalid_source',
  );
  validateSettings(input.settings);
  invariant(
    input.props &&
      typeof input.props === 'object' &&
      !Array.isArray(input.props) &&
      Buffer.byteLength(JSON.stringify(input.props)) <= 16 * 1024,
    'invalid_props',
  );
  invariant(['preview', 'export'].includes(input.mode), 'invalid_mode');
  invariant(
    Array.isArray(input.assets) && input.assets.length <= MAX_STAGED_ASSETS,
    'invalid_assets',
  );
  const ids = new Set();
  let fontCount = 0;
  for (const asset of input.assets) {
    closed(asset, ['id', 'mime', 'bytes', 'faces']);
    invariant(
      namePattern.test(asset.id) && !ids.has(asset.id),
      'invalid_asset_id',
    );
    ids.add(asset.id);
    invariant(
      [
        'image/png',
        'image/jpeg',
        'video/mp4',
        'audio/mpeg',
        'audio/wav',
        ...FONT_MIME_TYPES,
      ].includes(asset.mime),
      'invalid_asset_mime',
    );
    const isFont = FONT_MIME_TYPES.includes(asset.mime);
    if (isFont) fontCount += 1;
    if (asset.faces !== undefined) {
      invariant(isFont, 'invalid_font_faces');
      validateFontFaces(asset.faces);
    }
    const bytes = decodeBytes(asset.bytes);
    invariant(bytes.length > 0, 'empty_asset');
    validateSignature(bytes, asset.mime);
  }
  invariant(
    fontCount <= MAX_BRAND_FONTS &&
      input.assets.length - fontCount <= MAX_SOURCE_ASSETS,
    'invalid_assets',
  );
  invariant(
    Array.isArray(input.outputs) &&
      input.outputs.length > 0 &&
      input.outputs.length <= 8,
    'invalid_outputs',
  );
  const outputs = new Set();
  for (const output of input.outputs) {
    closed(output, ['format', 'frame']);
    invariant(['mp4', 'png', 'jpeg'].includes(output.format), 'invalid_format');
    invariant(
      output.format === 'mp4'
        ? output.frame === undefined
        : Number.isInteger(output.frame) &&
            output.frame >= 0 &&
            output.frame < input.settings.durationFrames,
      'invalid_frame',
    );
    const key = `${output.format}-${output.frame ?? ''}`;
    invariant(!outputs.has(key), 'duplicate_output');
    outputs.add(key);
  }
  invariant(
    Buffer.byteLength(JSON.stringify(input)) <= MAX_BYTES,
    'input_too_large',
  );
  return input;
}
export function validateFontFaces(faces) {
  invariant(
    Array.isArray(faces) && faces.length >= 1 && faces.length <= 8,
    'invalid_font_faces',
  );
  for (const face of faces) {
    closed(face, ['family', 'weight', 'style']);
    invariant(
      typeof face.family === 'string' && FONT_FAMILY_PATTERN.test(face.family),
      'invalid_font_faces',
    );
    invariant(
      Number.isInteger(face.weight) && face.weight >= 100 && face.weight <= 900,
      'invalid_font_faces',
    );
    invariant(FONT_STYLES.includes(face.style), 'invalid_font_faces');
  }
  return faces;
}
export function validateSignature(bytes, mime) {
  const signatures = {
    'image/png': () =>
      bytes.length >= 24 &&
      bytes
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    'image/jpeg': () =>
      bytes.length > 4 &&
      bytes[0] === 255 &&
      bytes[1] === 216 &&
      bytes.at(-2) === 255 &&
      bytes.at(-1) === 217,
    'video/mp4': () =>
      bytes.length >= 12 && bytes.toString('ascii', 4, 8) === 'ftyp',
    'audio/mpeg': () =>
      bytes.toString('ascii', 0, 3) === 'ID3' ||
      (bytes[0] === 255 && (bytes[1] & 224) === 224),
    'audio/wav': () =>
      bytes.toString('ascii', 0, 4) === 'RIFF' &&
      bytes.toString('ascii', 8, 12) === 'WAVE',
    'font/woff2': () => bytes.toString('ascii', 0, 4) === 'wOF2',
    'font/woff': () => bytes.toString('ascii', 0, 4) === 'wOFF',
    // A TrueType sfnt starts with version 1.0 or the Apple tag "true".
    'font/ttf': () =>
      bytes.length >= 12 &&
      (bytes.readUInt32BE(0) === 0x00010000 ||
        bytes.toString('ascii', 0, 4) === 'true'),
    'font/otf': () =>
      bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'OTTO',
  };
  invariant(signatures[mime]?.(), 'mime_signature_mismatch');
}
function jpegDimensions(bytes) {
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    invariant(bytes[offset] === 255, 'invalid_jpeg');
    const marker = bytes[offset + 1];
    offset += 2;
    const length = bytes.readUInt16BE(offset);
    invariant(length >= 2 && offset + length <= bytes.length, 'invalid_jpeg');
    if ([192, 193, 194].includes(marker))
      return {
        width: bytes.readUInt16BE(offset + 5),
        height: bytes.readUInt16BE(offset + 3),
      };
    offset += length;
  }
  throw new Error('missing_jpeg_dimensions');
}
const MAX_EVIDENCE_BYTES = 2 * 1024 * 1024;
function boundedText(value, limit, code) {
  invariant(typeof value === 'string' && value.length <= limit, code);
}
function validateBounds(bounds) {
  closed(bounds, ['x', 'y', 'width', 'height']);
  for (const key of ['x', 'y', 'width', 'height'])
    invariant(Number.isFinite(bounds[key]), 'invalid_evidence');
}
function validateEvidenceSource(source) {
  closed(source, ['kind', 'assetId', 'contentHash']);
  invariant(
    ['asset', 'embedded', 'external', 'unknown'].includes(source.kind),
    'invalid_evidence',
  );
  invariant(
    source.assetId === null || namePattern.test(source.assetId),
    'invalid_evidence',
  );
  invariant(
    source.contentHash === null ||
      SHA256_DIGEST_PATTERN.test(source.contentHash),
    'invalid_evidence',
  );
}
// Evidence is observation data from the trusted runner entrypoint; its text and
// font names still come from the untrusted composition, so keep every field closed.
export function validateEvidence(evidence) {
  closed(evidence, [
    'schemaVersion',
    'browser',
    'frameCount',
    'captures',
    'fontFaces',
    'assets',
    'diagnostics',
  ]);
  invariant(evidence.schemaVersion === 1, 'invalid_evidence');
  invariant(
    Buffer.byteLength(JSON.stringify(evidence)) <= MAX_EVIDENCE_BYTES,
    'evidence_too_large',
  );
  if (evidence.browser !== null) {
    closed(evidence.browser, ['product', 'revision']);
    for (const key of ['product', 'revision'])
      invariant(
        evidence.browser[key] === null ||
          typeof evidence.browser[key] === 'string',
        'invalid_evidence',
      );
  }
  invariant(
    Number.isInteger(evidence.frameCount) && evidence.frameCount >= 1,
    'invalid_evidence',
  );
  invariant(
    Array.isArray(evidence.captures) && evidence.captures.length <= 16,
    'invalid_evidence',
  );
  for (const capture of evidence.captures) {
    closed(capture, ['frame', 'textLayers', 'placedAssets']);
    invariant(Number.isInteger(capture.frame), 'invalid_evidence');
    invariant(
      Array.isArray(capture.textLayers) && capture.textLayers.length <= 256,
      'invalid_evidence',
    );
    for (const layer of capture.textLayers) {
      closed(layer, [
        'text',
        'isTextTruncated',
        'bounds',
        'fontFamily',
        'fontSizePx',
        'fontWeight',
        'fontStyle',
        'color',
        'opacity',
        'platformFonts',
      ]);
      boundedText(layer.text, 2000, 'invalid_evidence');
      boundedText(layer.fontFamily, 1024, 'invalid_evidence');
      invariant(typeof layer.isTextTruncated === 'boolean', 'invalid_evidence');
      validateBounds(layer.bounds);
      invariant(Number.isFinite(layer.fontSizePx), 'invalid_evidence');
      invariant(Number.isFinite(layer.opacity), 'invalid_evidence');
      closed(layer.color, ['css', 'hex']);
      boundedText(layer.color.css, 64, 'invalid_evidence');
      invariant(
        layer.color.hex === null || typeof layer.color.hex === 'string',
        'invalid_evidence',
      );
      invariant(
        layer.platformFonts === null ||
          (Array.isArray(layer.platformFonts) &&
            layer.platformFonts.length <= 16),
        'invalid_evidence',
      );
      for (const font of layer.platformFonts ?? []) {
        closed(font, [
          'familyName',
          'postScriptName',
          'isCustomFont',
          'glyphCount',
        ]);
        boundedText(font.familyName, 512, 'invalid_evidence');
        invariant(
          typeof font.isCustomFont === 'boolean' &&
            Number.isInteger(font.glyphCount),
          'invalid_evidence',
        );
      }
    }
    invariant(
      Array.isArray(capture.placedAssets) && capture.placedAssets.length <= 256,
      'invalid_evidence',
    );
    for (const placed of capture.placedAssets) {
      closed(placed, [
        'role',
        'sourceKind',
        'assetId',
        'contentHash',
        'bounds',
        'transform',
        'opacity',
      ]);
      invariant(
        ['image', 'video', 'background_image'].includes(placed.role),
        'invalid_evidence',
      );
      validateEvidenceSource({
        kind: placed.sourceKind,
        assetId: placed.assetId,
        contentHash: placed.contentHash,
      });
      validateBounds(placed.bounds);
      boundedText(placed.transform, 256, 'invalid_evidence');
      invariant(Number.isFinite(placed.opacity), 'invalid_evidence');
    }
  }
  invariant(
    Array.isArray(evidence.fontFaces) && evidence.fontFaces.length <= 64,
    'invalid_evidence',
  );
  for (const face of evidence.fontFaces) {
    closed(face, ['family', 'style', 'weight', 'platformFamily', 'source']);
    boundedText(face.family, 512, 'invalid_evidence');
    boundedText(face.style, 32, 'invalid_evidence');
    boundedText(face.weight, 32, 'invalid_evidence');
    invariant(
      face.platformFamily === null || typeof face.platformFamily === 'string',
      'invalid_evidence',
    );
    validateEvidenceSource(face.source);
  }
  invariant(
    Array.isArray(evidence.assets) &&
      evidence.assets.length <= MAX_STAGED_ASSETS,
    'invalid_evidence',
  );
  for (const asset of evidence.assets) {
    closed(asset, ['id', 'contentHash']);
    invariant(
      namePattern.test(asset.id) &&
        SHA256_DIGEST_PATTERN.test(asset.contentHash),
      'invalid_evidence',
    );
  }
  invariant(
    Array.isArray(evidence.diagnostics) &&
      evidence.diagnostics.length <= 32 &&
      evidence.diagnostics.every((code) => EVIDENCE_KEY_PATTERN.test(code)),
    'invalid_evidence',
  );
  return evidence;
}
export function validateMedia(media, settings) {
  closed(media, ['format', 'width', 'height', 'frame', 'bytes', 'evidence']);
  if (media.evidence !== undefined) validateEvidence(media.evidence);
  invariant(
    ['mp4', 'png', 'jpeg'].includes(media.format),
    'invalid_media_format',
  );
  invariant(
    media.width === settings.width && media.height === settings.height,
    'unexpected_dimensions',
  );
  const bytes = decodeBytes(media.bytes);
  validateSignature(
    bytes,
    media.format === 'mp4' ? 'video/mp4' : `image/${media.format}`,
  );
  if (media.format !== 'mp4') {
    const dims =
      media.format === 'png'
        ? { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
        : jpegDimensions(bytes);
    invariant(
      dims.width === settings.width && dims.height === settings.height,
      'encoded_dimensions_mismatch',
    );
  }
  return bytes;
}
const isFrame = (value, durationFrames) =>
  Number.isInteger(value) && value >= 0 && value < durationFrames;

// A composition runs in the same container as the analysis, so its report is as
// untrusted as its pixels: bounded lists of ordered frames inside the piece.
function validateMotion(motion, durationFrames) {
  closed(motion, ['stillSpans', 'cuts']);
  const { stillSpans, cuts } = motion;
  invariant(
    Array.isArray(stillSpans) && stillSpans.length <= MAX_STILL_SPANS,
    'invalid_motion',
  );
  stillSpans.forEach((span, index) => {
    closed(span, ['startFrame', 'endFrame']);
    invariant(
      isFrame(span.startFrame, durationFrames) &&
        isFrame(span.endFrame, durationFrames) &&
        span.startFrame < span.endFrame &&
        (index === 0 || span.startFrame >= stillSpans[index - 1].endFrame),
      'invalid_motion',
    );
  });
  invariant(
    Array.isArray(cuts) &&
      cuts.length <= MAX_MOTION_CUTS &&
      cuts.every(
        (cut, index) =>
          isFrame(cut, durationFrames) && cut > (cuts[index - 1] ?? 0),
      ),
    'invalid_motion',
  );
}

// The renderer picks the frames, so the protocol fixes what any choice must
// hold: PNG stills in time order, from the first frame to the last.
function previewRequests(media, durationFrames) {
  const last = durationFrames - 1;
  invariant(
    media.length >= Math.min(2, durationFrames) &&
      media.length <= MAX_PREVIEW_FRAMES &&
      media.every(
        (still, index) =>
          isFrame(still?.frame, durationFrames) &&
          (index === 0 || still.frame > media[index - 1].frame),
      ) &&
      media[0].frame === 0 &&
      media.at(-1).frame === last,
    'unexpected_preview_frames',
  );
  return media.map(({ frame }) => ({ format: 'png', frame }));
}

export function validateResult(result, input) {
  closed(result, ['rendererVersion', 'media', 'diagnostics', 'motion']);
  invariant(
    result.rendererVersion === RENDERER_VERSION,
    'renderer_version_mismatch',
  );
  invariant(
    Array.isArray(result.diagnostics) &&
      result.diagnostics.every((value) => typeof value === 'string') &&
      Buffer.byteLength(JSON.stringify(result.diagnostics)) <= MAX_DIAGNOSTICS,
    'invalid_diagnostics',
  );
  invariant(
    Array.isArray(result.media) && result.media.length <= 8,
    'invalid_media',
  );
  const hasFailed = result.diagnostics.length > 0;
  const isInspected = input.mode === 'preview' && !hasFailed;
  invariant(isInspected === Object.hasOwn(result, 'motion'), 'invalid_motion');
  if (isInspected) validateMotion(result.motion, input.settings.durationFrames);
  const expected = hasFailed
    ? []
    : isInspected
      ? previewRequests(result.media, input.settings.durationFrames)
      : input.outputs;
  invariant(result.media.length === expected.length, 'missing_outputs');
  result.media.forEach((media, index) => {
    invariant(
      media.format === expected[index].format &&
        media.frame === expected[index].frame,
      'unexpected_output',
    );
    validateMedia(media, input.settings);
  });
  invariant(
    Buffer.byteLength(JSON.stringify(result)) <= MAX_BYTES,
    'result_too_large',
  );
  return result;
}
