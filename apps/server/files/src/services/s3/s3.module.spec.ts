import { S3Module } from '@files/services/s3/s3.module';
import { S3Service } from '@files/services/s3/s3.service';
import { MODULE_METADATA } from '@nestjs/common/constants';

const moduleFiles = import.meta.glob<Record<string, unknown>>(
  '../../**/*.module.ts',
  { eager: true },
);

/** Whether a provider entry of a module makes the storage service itself. */
function isStorageProvider(provider: unknown): boolean {
  return (
    provider === S3Service ||
    (typeof provider === 'object' &&
      provider !== null &&
      'provide' in provider &&
      provider.provide === S3Service)
  );
}

describe('S3Module', () => {
  it('is the only module that makes the storage service, so no job skips the disk of a self-hosted install', () => {
    const modules = Object.values(moduleFiles)
      .flatMap((exports) => Object.values(exports))
      .filter((exported) => typeof exported === 'function');

    const makers = modules.filter((module) =>
      (Reflect.getMetadata(MODULE_METADATA.PROVIDERS, module) ?? []).some(
        isStorageProvider,
      ),
    );

    expect(modules.length).toBeGreaterThan(10);
    expect(makers).toEqual([S3Module]);
  });
});
