import {
  PUBLIC_TOOL_UPLOAD_WORKFLOW_ID,
  PublicToolUploadService,
} from '@api/collections/workflows/services/public-tool-upload.service';
import { PUBLIC_LONG_FORM_ORGANIZATION_ID } from '@api/collections/workflows/services/youtube-long-form-workflow.constants';
import { PUBLIC_TOOL_UPLOAD_MAX_BYTES } from '@genfeedai/contracts/constants';
import {
  BadRequestException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';

const STORAGE_KEY = 'ingredients/videos/upload-1';
const VIDEO = {
  contentType: 'video/mp4',
  filename: 'My talk.final.mp4',
  sizeBytes: 5_000_000,
};

/** Uploads over an in-memory token store and an in-memory bucket. */
function setup() {
  const stored = new Map<string, string>();
  const bucket = new Set<string>();
  const registered: string[] = [];
  const redis = {
    get: async (key: string) => stored.get(key) ?? null,
    set: async (key: string, value: string) => {
      stored.set(key, value);
      return 'OK';
    },
  };
  const files = {
    getPresignedUploadUrl: vi.fn(async () => ({
      publicUrl: '',
      s3Key: STORAGE_KEY,
      uploadUrl: 'https://bucket.example/signed',
    })),
    storedObjectExists: async (key: string) => bucket.has(key),
  };
  const runner = {
    registerWorkflow: vi.fn(),
    runWorkflow: vi.fn(
      async (input: { inputValues: { storageKey: string } }) => {
        registered.push(input.inputValues.storageKey);
        return { provenance: {}, result: { artifactId: 'artifact-1' } };
      },
    ),
  };
  const service = new PublicToolUploadService(
    { cdnUrl: 'https://cdn.example' } as never,
    files as never,
    { getPublisher: () => redis } as never,
    runner as never,
  );
  return { bucket, files, registered, runner, service, stored };
}

describe('PublicToolUploadService', () => {
  it('names a finished upload by an opaque token it never stores in clear', async () => {
    const { bucket, service, stored } = setup();
    const upload = await service.prepare(VIDEO);
    bucket.add(STORAGE_KEY);

    expect(upload.uploadUrl).toBe('https://bucket.example/signed');
    expect(upload.uploadToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify([...stored])).not.toContain(upload.uploadToken);
    await expect(service.requireUploaded(upload.uploadToken)).resolves.toEqual({
      contentType: 'video/mp4',
      mediaUrl: `https://cdn.example/${STORAGE_KEY}`,
      storageKey: STORAGE_KEY,
      title: 'My talk.final',
      uploadArtifactId: 'artifact-1',
    });
  });

  it('registers every upload for deletion under the public tools organization', async () => {
    const { registered, runner, service } = setup();
    await service.prepare(VIDEO);

    expect(registered).toEqual([STORAGE_KEY]);
    expect(runner.runWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        canonicalId: PUBLIC_TOOL_UPLOAD_WORKFLOW_ID,
        organizationId: PUBLIC_LONG_FORM_ORGANIZATION_ID,
      }),
    );
  });

  it('hands out no upload URL when the file cannot be registered for deletion', async () => {
    const { runner, service, stored } = setup();
    runner.runWorkflow.mockRejectedValueOnce(new Error('database down'));

    await expect(service.prepare(VIDEO)).rejects.toThrow('database down');
    expect(stored.size).toBe(0);
  });

  it.each([
    [
      'a file over the limit',
      { ...VIDEO, sizeBytes: PUBLIC_TOOL_UPLOAD_MAX_BYTES + 1 },
      PayloadTooLargeException,
    ],
    [
      'a file that is not a video',
      { ...VIDEO, contentType: 'text/html' },
      UnsupportedMediaTypeException,
    ],
  ])('refuses %s before signing anything', async (_name, input, error) => {
    const { files, service } = setup();

    await expect(service.prepare(input)).rejects.toBeInstanceOf(error);
    expect(files.getPresignedUploadUrl).not.toHaveBeenCalled();
  });

  it('refuses an unknown token and an upload that never finished', async () => {
    const { service } = setup();
    const { uploadToken } = await service.prepare(VIDEO);

    await expect(service.requireUploaded(uploadToken)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.requireUploaded('b'.repeat(43))).rejects.toMatchObject(
      {
        response: { code: 'public_tool_upload_expired' },
      },
    );
  });
});
