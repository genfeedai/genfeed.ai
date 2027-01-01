import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { escapeSystemEmailHtml } from '@helpers/email/system-email.helper';
import { traced } from '@libs/tracing/traced';
import { z } from 'zod';

export function storySchema(count: number) {
  return z.object({
    scenes: z
      .array(
        z.object({
          narration: z.string().trim().min(1).max(140),
          imagePrompt: z.string().trim().min(1).max(800),
          // Every scene is filmed, so every scene needs its shot.
          motionPrompt: z.string().trim().min(1).max(300),
        }),
      )
      .length(count),
  });
}

/**
 * The files service has these installed. It draws the bare name `serif` in a
 * monospace font, so the font is named.
 */
export const STORY_SERIF = 'Liberation Serif, Times New Roman, serif';
export const STORY_SANS = 'Liberation Sans, Arial, sans-serif';

/** Only the flattened, branded JPEG leaves the server. */
export const renderFilmPoster = traced(
  'renderFilmPoster',
  async (
    files: Pick<FilesClientService, 'processImage'>,
    raw: Buffer,
    title: string,
    printable = false,
  ) => {
    const safe = escapeSystemEmailHtml(title.replace(/\p{Cc}/gu, ' '));
    const size = Math.min(58, Math.floor(1130 / title.length));
    const overlay =
      Buffer.from(`<svg width="900" height="1600" xmlns="http://www.w3.org/2000/svg">
 <defs><linearGradient id="shade" x2="0" y2="1"><stop stop-color="#130e22" stop-opacity="0"/><stop offset="1" stop-color="#130e22"/></linearGradient></defs>
 <rect y="1060" width="900" height="540" fill="url(#shade)"/>
 <g text-anchor="middle" fill="#fff3ca"><text x="450" y="1400" font-family="${STORY_SERIF}" font-size="${size}">${safe}</text>
 <text x="450" y="1490" font-family="${STORY_SANS}" font-size="26" letter-spacing="9">GENFEED</text>
 <text x="450" y="830" transform="rotate(-27 450 830)" font-size="110" font-family="${STORY_SANS}" opacity="${printable ? 0 : 0.42}">Genfeed</text></g></svg>`);
    return (
      await files.processImage(raw, {
        outputs: [
          {
            encode: { format: 'jpeg', quality: 90 },
            steps: [
              { op: 'resize', width: 900, height: 1600 },
              { op: 'compositeSvg', inputBase64: overlay.toString('base64') },
            ],
          },
        ],
      })
    ).outputs[0].data;
  },
);
export const storyImage = traced(
  'storyImage',
  async (
    files: Pick<FilesClientService, 'processImage'>,
    image: Buffer,
    width: number,
    height: number,
  ) => {
    return (
      await files.processImage(image, {
        outputs: [
          {
            encode: { format: 'jpeg', quality: 90 },
            steps: [
              { op: 'rotate' },
              { op: 'resize', width, height, fit: 'contain' },
            ],
          },
        ],
      })
    ).outputs[0].data;
  },
);
export function embeddedImage(
  jpeg: Buffer,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  return `<image x="${x}" y="${y}" width="${width}" height="${height}" xlink:href="data:image/jpeg;base64,${jpeg.toString('base64')}"/>`;
}
export function pageSvg(width: number, height: number, content: string) {
  return Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><rect width="100%" height="100%" fill="#fff6e2"/>${content}</svg>`,
  );
}
