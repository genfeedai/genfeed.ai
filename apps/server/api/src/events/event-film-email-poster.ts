import { filmPosterTitle } from '@api/events/event-film-catalog';
import type { FilmOrder } from '@api/events/event-film-media.service';
import { renderFilmPoster } from '@api/events/event-film-story';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { downloadBounded } from '@libs/security/bounded-download';
import { traced } from '@libs/tracing/traced';

// Allow room for base64 expansion, HTML, text and headers in a 100 KB JSON request.
const POSTER_BYTES = 60 * 1024;

function playMark(width: number, height: number) {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 900 1600">
 <g transform="translate(450 940)"><circle cy="3" r="118" fill="#180d14" opacity=".23"/>
 <circle r="111" fill="#fffdf8" opacity=".96"/>
 <path d="M-28 -44 Q-28 -54 -18 -48L52 -6Q63 0 52 6L-18 48Q-28 54 -28 44Z" fill="#21131f"/></g></svg>`).toString(
    'base64',
  );
}

async function read(files: FilesClientService, key: string) {
  const url = await files.getPresignedDownloadUrlForObjectKey(key);
  const { data } = await downloadBounded(url, {
    maxBytes: 25 * 1024 * 1024,
    deadlineMs: 15000,
    destination: { allowedSchemes: ['https:'] },
    createError: () => new Error('Poster unavailable'),
    timeoutError: new Error('Poster timeout'),
  });
  return data;
}

export const filmEmailPoster = traced(
  'filmEmailPoster',
  async (files: FilesClientService, order: FilmOrder, ready: boolean) => {
    const key = (kind: string) =>
      order.film.items.find((item) => item.kind === kind)?.storageKey;
    const source = key(ready ? 'print' : 'poster');
    const cover = ready ? key('cover') : null;
    if (!source && !cover) return;
    let poster = source
      ? await read(files, source).catch(() => undefined)
      : undefined;
    if (!poster && cover)
      poster = await renderFilmPoster(
        files,
        await read(files, cover),
        filmPosterTitle(order),
        true,
      );
    if (!poster) return;
    const { outputs } = await files.processImage(poster, {
      firstUnderBytes: POSTER_BYTES,
      outputs: [468, 378, 288].map((width, index) => {
        const height = (width / 9) * 16;
        return {
          encode: { format: 'jpeg', mozjpeg: true, quality: 78 - index * 10 },
          steps: [
            { op: 'resize', width, height },
            ...(ready
              ? [
                  {
                    op: 'compositeSvg' as const,
                    inputBase64: playMark(width, height),
                  },
                ]
              : []),
          ],
        };
      }),
    });
    return outputs
      .find(({ data }) => data.length > 0 && data.length <= POSTER_BYTES)
      ?.data.toString('base64');
  },
);
