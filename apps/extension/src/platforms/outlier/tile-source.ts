export interface TileSource {
  externalIdentity?: string;
  thumbnailUrl?: string;
  title?: string;
  url?: string;
}

export function tilePreview(
  tile: Element,
): Pick<TileSource, 'title' | 'thumbnailUrl'> {
  const image = tile.querySelector('img');
  const src = image?.currentSrc || image?.src;
  return {
    thumbnailUrl: src?.startsWith('https://') ? src : undefined,
    title:
      image?.alt.trim() ||
      tile.getAttribute('title')?.trim() ||
      tile.getAttribute('aria-label')?.trim() ||
      undefined,
  };
}
