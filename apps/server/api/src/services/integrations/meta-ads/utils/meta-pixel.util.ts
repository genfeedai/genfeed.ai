import type { MetaAdPixel } from '@genfeedai/contracts/interfaces';

/** https://developers.facebook.com/docs/marketing-api/reference/ads-pixel/ */
export const META_PIXEL_FIELDS = 'id,name,last_fired_time,is_unavailable';

export type MetaGraphPixel = {
  id: string;
  name?: string;
  last_fired_time?: string;
  is_unavailable?: boolean;
};

/** The pixels that can be used, without the ones Meta marks unavailable. */
export function readMetaPixels(pixels: MetaGraphPixel[]): MetaAdPixel[] {
  return pixels
    .filter((pixel) => !pixel.is_unavailable)
    .map(({ id, last_fired_time, name }) => {
      const lastEvent = new Date(last_fired_time ?? 0);
      return {
        id,
        // An empty date stands for a pixel that never got an event.
        ...(lastEvent.getTime() > 0
          ? { lastEventAt: lastEvent.toISOString() }
          : {}),
        name: name || id,
      };
    });
}
