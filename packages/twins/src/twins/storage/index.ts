import { createHash } from 'node:crypto';
import type { EmulatorContext } from 'emulate';
import { defineTwin, type Twin } from '../../twin.js';
import { emptyState, type StorageState, type StoredObject } from './state.js';
import { escapeXml, s3Error, xmlResponse } from './xml.js';

export type { StorageState, StoredObject } from './state.js';

/** The bucket the app's files service writes to, and the host that serves it. */
export const CDN_HOST = 'cdn.genfeed.ai';
export const CDN_BUCKET = 'cdn.genfeed.ai';
/** Folder of the CDN bucket the fixture files are served from. */
export const MEDIA_PREFIX = 'twin-media';
export const STORAGE_HOSTS = ['*.amazonaws.com', CDN_HOST] as const;

type Context = Parameters<
  Parameters<EmulatorContext<StorageState>['app']['get']>[1]
>[0];

interface Target {
  bucket: string;
  /** Empty for a bucket-level request. */
  key: string;
  /** Served from the CDN host: read only. */
  isCdn: boolean;
}

const VIRTUAL_HOST = /^(.+)\.s3[.-][a-z0-9.-]*amazonaws\.com$/u;
const LEADING_SLASH = /^\//u;

function md5(body: Buffer): string {
  return `"${createHash('md5').update(body).digest('hex')}"`;
}

function targetOf(c: Context): Target {
  const host = (c.req.header('x-forwarded-host') ?? '').toLowerCase();
  const path = decodeURIComponent(c.req.path).replace(LEADING_SLASH, '');
  if (host === CDN_HOST) {
    return { bucket: CDN_BUCKET, isCdn: true, key: path };
  }
  const virtual = VIRTUAL_HOST.exec(host);
  if (virtual?.[1]) {
    return { bucket: virtual[1], isCdn: false, key: path };
  }
  const slash = path.indexOf('/');
  return slash === -1
    ? { bucket: path, isCdn: false, key: '' }
    : {
        bucket: path.slice(0, slash),
        isCdn: false,
        key: path.slice(slash + 1),
      };
}

function bucketOf(state: StorageState, name: string) {
  state.buckets[name] ??= {};
  return state.buckets[name];
}

function stored(body: Buffer, contentType: string): StoredObject {
  return {
    body: body.toString('base64'),
    contentType,
    etag: md5(body),
    lastModified: new Date().toUTCString(),
  };
}

function objectResponse(
  object: StoredObject,
  rangeHeader: string | undefined,
  isHead: boolean,
): Response {
  const body = Buffer.from(object.body, 'base64');
  const headers: Record<string, string> = {
    'accept-ranges': 'bytes',
    'content-type': object.contentType,
    etag: object.etag,
    'last-modified': object.lastModified,
  };
  const range = RANGE.exec(rangeHeader ?? '');
  if (range && (range[1] || range[2])) {
    const start = range[1]
      ? Number(range[1])
      : Math.max(body.length - Number(range[2]), 0);
    const end =
      range[1] && range[2]
        ? Math.min(Number(range[2]), body.length - 1)
        : body.length - 1;
    const slice = body.subarray(start, end + 1);
    return new Response(isHead ? null : slice, {
      headers: {
        ...headers,
        'content-length': String(slice.length),
        'content-range': `bytes ${start}-${end}/${body.length}`,
      },
      status: 206,
    });
  }
  return new Response(isHead ? null : body, {
    headers: { ...headers, 'content-length': String(body.length) },
    status: 200,
  });
}

function listResponse(
  bucket: string,
  objects: Record<string, StoredObject>,
  prefix: string,
): Response {
  const keys = Object.keys(objects)
    .filter((key) => key.startsWith(prefix))
    .sort();
  const contents = keys
    .map((key) => {
      const object = objects[key];
      return `<Contents><Key>${escapeXml(key)}</Key><LastModified>${new Date(object.lastModified).toISOString()}</LastModified><ETag>${escapeXml(object.etag)}</ETag><Size>${Buffer.from(object.body, 'base64').length}</Size><StorageClass>STANDARD</StorageClass></Contents>`;
    })
    .join('');
  return xmlResponse(
    `<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>${escapeXml(bucket)}</Name><Prefix>${escapeXml(prefix)}</Prefix><KeyCount>${keys.length}</KeyCount><MaxKeys>1000</MaxKeys><IsTruncated>false</IsTruncated>${contents}</ListBucketResult>`,
  );
}

export interface StorageTwinOptions {
  /** Files placed in the `cdn.genfeed.ai` bucket at start and after every reset. */
  fixtures?: readonly StorageFixture[];
}

export interface StorageFixture {
  key: string;
  body: Buffer;
  contentType: string;
}

function seedBuckets(
  fixtures: readonly StorageFixture[],
): StorageState['buckets'] {
  const objects: Record<string, StoredObject> = {};
  for (const fixture of fixtures) {
    objects[fixture.key] = stored(fixture.body, fixture.contentType);
  }
  return { [CDN_BUCKET]: objects };
}

const RANGE = /^bytes=(\d*)-(\d*)$/u;
const DELETE_KEY = /<Key>([^<]*)<\/Key>/gu;

/**
 * A twin of S3 and the CDN in front of it, for the files service. It keeps
 * objects in memory: put (also by multipart), get with ranges, head, copy,
 * delete (also several at once) and list. The CDN host serves the same
 * `cdn.genfeed.ai` bucket, so a URL the app stores resolves to the bytes it
 * uploaded. Any bucket name is accepted, so a bucket never has to be created.
 */
export function createStorageTwin(options: StorageTwinOptions = {}): Twin {
  const seeded = seedBuckets(options.fixtures ?? []);
  return defineTwin<StorageState>({
    hosts: STORAGE_HOSTS,
    name: 'storage',
    routes({ app, state }) {
      app.get('/__twin/objects', (c) =>
        c.json({
          data: Object.entries(state.buckets).flatMap(([bucket, objects]) =>
            Object.entries(objects).map(([key, object]) => ({
              bucket,
              contentType: object.contentType,
              key,
              size: Buffer.from(object.body, 'base64').length,
            })),
          ),
        }),
      );

      const handle = async (c: Context): Promise<Response> => {
        const target = targetOf(c);
        const method = c.req.method;
        const query = new URL(c.req.url).searchParams;
        const resource = `/${target.bucket}/${target.key}`;
        const objects = bucketOf(state, target.bucket);

        if (target.isCdn && method !== 'GET' && method !== 'HEAD') {
          return s3Error(
            403,
            'AccessDenied',
            'The CDN is read only.',
            resource,
          );
        }

        if (!target.key) {
          if (method === 'GET') {
            return listResponse(
              target.bucket,
              objects,
              query.get('prefix') ?? '',
            );
          }
          if (method === 'HEAD' || method === 'PUT') {
            return new Response(null, { status: 200 });
          }
          if (method === 'POST' && query.has('delete')) {
            const body = await c.req.text();
            const deleted = [...body.matchAll(DELETE_KEY)].map(
              (match) => match[1],
            );
            for (const key of deleted) {
              delete objects[key];
            }
            return xmlResponse(
              `<DeleteResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${deleted.map((key) => `<Deleted><Key>${escapeXml(key)}</Key></Deleted>`).join('')}</DeleteResult>`,
            );
          }
          return s3Error(
            405,
            'MethodNotAllowed',
            'Not supported by the twin.',
            resource,
          );
        }

        if (method === 'POST' && query.has('uploads')) {
          state.counter += 1;
          const uploadId = `twinupload${String(state.counter).padStart(6, '0')}`;
          state.uploads[uploadId] = {
            bucket: target.bucket,
            contentType:
              c.req.header('content-type') ?? 'application/octet-stream',
            key: target.key,
            parts: {},
          };
          return xmlResponse(
            `<InitiateMultipartUploadResult><Bucket>${escapeXml(target.bucket)}</Bucket><Key>${escapeXml(target.key)}</Key><UploadId>${uploadId}</UploadId></InitiateMultipartUploadResult>`,
          );
        }
        const uploadId = query.get('uploadId');
        if (uploadId) {
          const upload = state.uploads[uploadId];
          if (!upload) {
            return s3Error(404, 'NoSuchUpload', 'Unknown upload.', resource);
          }
          if (method === 'PUT') {
            const part = Buffer.from(await c.req.arrayBuffer());
            upload.parts[Number(query.get('partNumber'))] =
              part.toString('base64');
            return new Response(null, {
              headers: { etag: md5(part) },
              status: 200,
            });
          }
          if (method === 'POST') {
            const body = Buffer.concat(
              Object.entries(upload.parts)
                .sort(([a], [b]) => Number(a) - Number(b))
                .map(([, part]) => Buffer.from(part, 'base64')),
            );
            bucketOf(state, upload.bucket)[upload.key] = stored(
              body,
              upload.contentType,
            );
            delete state.uploads[uploadId];
            return xmlResponse(
              `<CompleteMultipartUploadResult><Bucket>${escapeXml(upload.bucket)}</Bucket><Key>${escapeXml(upload.key)}</Key><ETag>${escapeXml(md5(body))}</ETag></CompleteMultipartUploadResult>`,
            );
          }
          if (method === 'DELETE') {
            delete state.uploads[uploadId];
            return new Response(null, { status: 204 });
          }
        }

        if (method === 'PUT') {
          const copySource = c.req.header('x-amz-copy-source');
          if (copySource) {
            const [sourceBucket, ...sourceKey] = decodeURIComponent(copySource)
              .replace(LEADING_SLASH, '')
              .split('/');
            const source = state.buckets[sourceBucket]?.[sourceKey.join('/')];
            if (!source) {
              return s3Error(
                404,
                'NoSuchKey',
                'The source key does not exist.',
                resource,
              );
            }
            objects[target.key] = {
              ...source,
              lastModified: new Date().toUTCString(),
            };
            return xmlResponse(
              `<CopyObjectResult><ETag>${escapeXml(source.etag)}</ETag></CopyObjectResult>`,
            );
          }
          const body = Buffer.from(await c.req.arrayBuffer());
          const object = stored(
            body,
            c.req.header('content-type') ?? 'application/octet-stream',
          );
          objects[target.key] = object;
          return new Response(null, {
            headers: { etag: object.etag },
            status: 200,
          });
        }

        if (method === 'GET' || method === 'HEAD') {
          const object = objects[target.key];
          if (!object) {
            return method === 'HEAD'
              ? new Response(null, { status: 404 })
              : s3Error(
                  404,
                  'NoSuchKey',
                  'The specified key does not exist.',
                  resource,
                );
          }
          return objectResponse(
            object,
            c.req.header('range'),
            method === 'HEAD',
          );
        }

        if (method === 'DELETE') {
          delete objects[target.key];
          return new Response(null, { status: 204 });
        }

        return s3Error(
          405,
          'MethodNotAllowed',
          'Not supported by the twin.',
          resource,
        );
      };
      for (const method of ['GET', 'HEAD', 'PUT', 'POST', 'DELETE']) {
        app.on(method, '/*', handle);
      }
    },
    state: () => emptyState(seeded),
  });
}
