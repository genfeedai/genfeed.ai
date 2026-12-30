import path from 'node:path';

/** The upload's name with the extension of its content type when it has none. */
export function filenameForUpload(
  contentType: string,
  filename = 'upload',
): string {
  if (path.extname(filename)) {
    return filename;
  }

  const mime = contentType.split(';')[0]?.trim().toLowerCase();
  switch (mime) {
    case 'application/zip':
      return `${filename}.zip`;
    case 'audio/mpeg':
      return `${filename}.mp3`;
    case 'image/gif':
      return `${filename}.gif`;
    case 'image/jpeg':
      return `${filename}.jpg`;
    case 'image/png':
      return `${filename}.png`;
    case 'image/webp':
      return `${filename}.webp`;
    case 'video/mp4':
    case 'video/quicktime':
    case 'video/webm':
      return `${filename}.mp4`;
    default:
      return filename;
  }
}
