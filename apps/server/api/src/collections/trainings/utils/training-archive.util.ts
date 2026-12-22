import { traced } from '@libs/tracing/traced';
import type * as archiver from 'archiver';

type ZipArchiveConstructor = new (options: {
  zlib: { level: number };
}) => archiver.Archiver;

/** The training archive Replicate reads, built without touching the disk. */
export const zipTrainingImages = traced(
  'zipTrainingImages',
  async (images: Buffer[]): Promise<Buffer> => {
    // archiver@8 exports ZipArchive at runtime; some bundled type surfaces omit it.
    const { ZipArchive } = (await import('archiver')) as typeof archiver & {
      ZipArchive: ZipArchiveConstructor;
    };
    const archive = new ZipArchive({ zlib: { level: 9 } });
    const chunks: Buffer[] = [];
    const ended = new Promise<void>((resolve, reject) => {
      archive.on('data', (chunk: Buffer) => chunks.push(chunk));
      archive.on('end', () => resolve());
      archive.on('error', reject);
    });

    images.forEach((image, index) => {
      archive.append(image, { name: `training/image_${index + 1}.jpeg` });
    });
    await Promise.all([archive.finalize(), ended]);

    return Buffer.concat(chunks);
  },
);
