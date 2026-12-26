import {
  buildSelfHostedUploadBody,
  isSelfHostedUploadUrl,
} from '@genfeedai/helpers/media/signed-upload.helper';
import axios from 'axios';

/** The signed URL lives one hour; a long video can need most of it. */
const UPLOAD_TIMEOUT_MS = 3_600_000;

export type UploadProgressCallback = (
  progress: number,
  loaded: number,
  total: number,
) => void;

/** Sends a browser file to the upload URL the API handed out for it. */
export async function uploadFileToSignedUrl(
  file: File,
  uploadUrl: string,
  progressCallback?: UploadProgressCallback,
  localUpload?: { key: string; type: string },
): Promise<void> {
  const onUploadProgress = (progressEvent: {
    loaded: number;
    total?: number;
  }) => {
    const percentCompleted = Math.round(
      (progressEvent.loaded * 100) / (progressEvent.total || 1),
    );

    progressCallback?.(
      percentCompleted,
      progressEvent.loaded,
      progressEvent.total || 0,
    );
  };

  if (isSelfHostedUploadUrl(uploadUrl)) {
    if (!localUpload) {
      throw new Error(
        'uploadFileToSignedUrl: self-hosted uploads require { key, type }',
      );
    }

    await axios.post(
      uploadUrl,
      buildSelfHostedUploadBody({
        contentType: file.type,
        dataUrl: await readFileAsDataUrl(file),
        key: localUpload.key,
        type: localUpload.type,
      }),
      {
        headers: { 'Content-Type': 'application/json' },
        onUploadProgress,
        timeout: UPLOAD_TIMEOUT_MS,
      },
    );
    return;
  }

  await axios.put(uploadUrl, file, {
    headers: { 'Content-Type': file.type },
    onUploadProgress,
    timeout: UPLOAD_TIMEOUT_MS,
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () =>
      reject(reader.error ?? new Error('Failed to read file for upload'));
    reader.readAsDataURL(file);
  });
}
