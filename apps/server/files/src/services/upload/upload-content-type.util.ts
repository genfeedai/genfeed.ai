import path from 'node:path';

export const SVG_CONTENT_TYPE = 'image/svg+xml';
const GLB_CONTENT_TYPE = 'model/gltf-binary';

export function getExtensionFromContentType(contentType: string): string {
  const mime = contentType.split(';')[0]?.trim().toLowerCase();
  switch (mime) {
    case 'application/pdf':
      return '.pdf';
    case 'application/zip':
      return '.zip';
    case 'image/gif':
      return '.gif';
    case 'image/jpeg':
      return '.jpg';
    case 'image/png':
      return '.png';
    case SVG_CONTENT_TYPE:
      return '.svg';
    case 'image/webp':
      return '.webp';
    case GLB_CONTENT_TYPE:
      return '.glb';
    case 'video/mp4':
    case 'video/quicktime':
    case 'video/webm':
      return '.mp4';
    default:
      return mime?.startsWith('audio/')
        ? getAudioExtensionFromContentType(mime)
        : '';
  }
}

/**
 * ffprobe sniffs the content, but the probe's path guard only accepts an
 * allowlisted extension, so audio gets one derived from the declared type.
 */
export function getAudioExtensionFromContentType(mime: string): string {
  switch (mime) {
    case 'audio/aac':
      return '.aac';
    case 'audio/flac':
    case 'audio/x-flac':
      return '.flac';
    case 'audio/mp4':
    case 'audio/x-m4a':
      return '.m4a';
    case 'audio/ogg':
    case 'audio/opus':
      return '.ogg';
    case 'audio/wav':
    case 'audio/wave':
    case 'audio/x-wav':
      return '.wav';
    case 'audio/webm':
      return '.webm';
    default:
      return '.mp3';
  }
}

/**
 * A usable media type from a transport header, or undefined when the header
 * is absent or carries no information (octet-stream), so callers can fall
 * back to the extension sniff.
 */
export function normalizeContentType(value?: string): string | undefined {
  const mime = value?.split(';')[0]?.trim().toLowerCase();
  if (!mime || mime === 'application/octet-stream') {
    return undefined;
  }
  return mime;
}

export function resolveContentType(headerValue?: string, url?: string): string {
  const fromUrl = url ? getExtensionFromUrl(url) : '';
  // Model hosts serve GLB as octet-stream; the extension is the better signal.
  if (
    fromUrl === '.glb' &&
    (!headerValue ||
      headerValue.split(';')[0]?.trim().toLowerCase() ===
        'application/octet-stream')
  ) {
    return GLB_CONTENT_TYPE;
  }

  if (headerValue && typeof headerValue === 'string') {
    return headerValue;
  }

  if (!url) {
    return 'application/octet-stream';
  }

  const extension = getExtensionFromUrl(url);
  switch (extension) {
    case '.mp4':
    case '.mov':
    case '.webm':
    case '.mkv':
      return 'video/mp4';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.png':
      return 'image/png';
    case '.svg':
      return SVG_CONTENT_TYPE;
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.wav':
      return 'audio/wav';
    case '.mp3':
      return 'audio/mpeg';
    case '.m4a':
      return 'audio/mp4';
    case '.ogg':
      return 'audio/ogg';
    case '.pdf':
      return 'application/pdf';
    case '.zip':
      return 'application/zip';
    case '.glb':
      return GLB_CONTENT_TYPE;
    default:
      return 'application/octet-stream';
  }
}

function getExtensionFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return path.extname(parsed.pathname).toLowerCase();
  } catch {
    return path.extname(url).toLowerCase();
  }
}
