import { PHOTO_MAX_BYTES, PHOTO_TYPES } from './christmas-format';

/** Long enough for a face in a film frame, far under the upload limit. */
const MAX_EDGE = 2560;

export type PhotoRefusal = 'file_size' | 'file_type';

const EXTENSION = /\.\w+$/;

const isAllowedType = (type: string) =>
  (PHOTO_TYPES as readonly string[]).includes(type);

/** Whether the API takes the file as it is. */
export const isUploadablePhoto = (file: File) =>
  isAllowedType(file.type) && file.size <= PHOTO_MAX_BYTES;

/**
 * A smaller JPEG copy of a photo the API would refuse. Current phone cameras write photos over the limit,
 * and a buyer cannot resize one from the picker. A file the browser cannot
 * decode is refused.
 */
export async function preparePhoto(file: File): Promise<File | PhotoRefusal> {
  const refusal = isAllowedType(file.type) ? 'file_size' : 'file_type';
  if (!file.type.startsWith('image/')) return refusal;
  try {
    const bitmap = await createImageBitmap(file, {
      imageOrientation: 'from-image',
    });
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext('2d');
    if (!context) return refusal;
    // JPEG has no transparency; without a ground it turns black.
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.9),
    );
    if (!blob || blob.size > PHOTO_MAX_BYTES) return refusal;
    return new File([blob], file.name.replace(EXTENSION, '.jpg'), {
      type: 'image/jpeg',
    });
  } catch {
    return refusal;
  }
}
