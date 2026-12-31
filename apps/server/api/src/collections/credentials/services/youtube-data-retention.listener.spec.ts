import { YoutubeDataRetentionService } from '@api/collections/credentials/services/youtube-data-retention.service';
import { CREDENTIAL_DISCONNECTING_EVENT } from '@api/collections/credentials/utils/credential-disconnect.event';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { EventEmitter2, EventEmitterModule } from '@nestjs/event-emitter';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('YouTube disconnect listener', () => {
  const updateMany = vi.fn();
  const fetchMock = vi.fn();
  let module: TestingModule;
  let events: EventEmitter2;

  beforeEach(async () => {
    vi.spyOn(EncryptionUtil, 'decrypt').mockImplementation((value) => value);
    vi.stubGlobal('fetch', fetchMock);
    updateMany.mockReset();
    module = await Test.createTestingModule({
      imports: [EventEmitterModule.forRoot()],
      providers: [
        YoutubeDataRetentionService,
        {
          provide: PrismaService,
          useValue: {
            credential: {
              findMany: async () => [],
              findFirst: async () => ({
                brandId: 'brand-1',
                externalId: 'channel-1',
                id: 'credential-1',
                organizationId: 'org-1',
                refreshToken: 'refresh',
              }),
              updateMany,
            },
            user: { findMany: async () => [] },
          },
        },
        { provide: ActivityRecorderService, useValue: { dispatch: vi.fn() } },
        { provide: LoggerService, useValue: { error: vi.fn() } },
        { provide: FilesClientService, useValue: {} },
        { provide: ConfigService, useValue: { get: () => undefined } },
      ],
    }).compile();
    await module.init();
    events = module.get(EventEmitter2);
  });

  afterEach(async () => {
    await module.close();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const disconnect = () =>
    events.emitAsync(CREDENTIAL_DISCONNECTING_EVENT, {
      credentialId: 'credential-1',
    });

  it('revokes and dates the deletion when an account is disconnecting', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 200 }));

    await disconnect();

    expect(updateMany).toHaveBeenCalled();
  });

  it('tells the member when Google cannot be told, and still dates the deletion', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 500 }));

    await expect(disconnect()).rejects.toThrow('keeps trying');
    expect(updateMany).toHaveBeenCalledOnce();
  });
});
