import type { EventOrderImage } from './christmas-api';

async function fetchPhoto(url: string, name: string): Promise<File> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Photo ${response.status}`);
  }
  const blob = await response.blob();
  return new File([blob], name, { type: blob.type || 'image/jpeg' });
}

function download(href: string, name: string): void {
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = name;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

/**
 * Saves every photo. On a phone the share sheet with the files in it is the
 * way to reach the camera roll ("Save 9 images"), so it goes first; elsewhere
 * each photo downloads as its own file. If the image host does not allow the
 * page to read the files, the links download directly.
 */
export async function savePhotos(
  images: readonly EventOrderImage[],
  prefix: string,
): Promise<void> {
  const names = images.map((_, index) => `${prefix}-${index + 1}.jpg`);
  try {
    const files = await Promise.all(
      images.map((image, index) => fetchPhoto(image.url, names[index] ?? '')),
    );
    if (navigator.canShare?.({ files })) {
      try {
        await navigator.share({ files });
        return;
      } catch (error) {
        // A dismissed sheet is a choice, not a failure.
        if (error instanceof DOMException && error.name === 'AbortError') {
          return;
        }
      }
    }
    for (const [index, file] of files.entries()) {
      const objectUrl = URL.createObjectURL(file);
      download(objectUrl, names[index] ?? file.name);
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
      await new Promise((resolve) => window.setTimeout(resolve, 250));
    }
  } catch {
    for (const [index, image] of images.entries()) {
      download(image.url, names[index] ?? '');
      await new Promise((resolve) => window.setTimeout(resolve, 250));
    }
  }
}
