/** A picture that is not in by then is left out rather than waited for. */
const MEASURE_TIMEOUT_MS = 3_000;

interface Picture {
  aspectRatio?: string;
  pictureUrl: string;
}

type Shaped<T extends Picture> = T & { aspectRatio: string };

export function hasShape<T extends Picture>(picture: T): picture is Shaped<T> {
  return Boolean(picture.aspectRatio);
}

/** Loads the picture to read its shape; null when it is broken or too slow. */
function measurePicture(url: string): Promise<string | null> {
  return new Promise((resolve) => {
    const image = new Image();
    const timer = setTimeout(() => resolve(null), MEASURE_TIMEOUT_MS);
    image.onload = () => {
      clearTimeout(timer);
      const { naturalHeight, naturalWidth } = image;
      resolve(
        naturalWidth > 0 && naturalHeight > 0
          ? `${naturalWidth} / ${naturalHeight}`
          : null,
      );
    };
    image.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    image.src = url;
  });
}

/**
 * Gives every picture its shape before any is shown, so no card moves when one
 * loads. A picture whose shape cannot be read is left out.
 */
export async function withPictureShapes<T extends Picture>(
  pictures: readonly T[],
): Promise<Shaped<T>[]> {
  const measured = await Promise.all(
    pictures.map(async (picture) => ({
      ...picture,
      aspectRatio:
        picture.aspectRatio ??
        (await measurePicture(picture.pictureUrl)) ??
        undefined,
    })),
  );
  return measured.filter(hasShape);
}
