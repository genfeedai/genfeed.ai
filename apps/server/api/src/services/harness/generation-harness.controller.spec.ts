import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { CreateImageDto } from '@api/collections/images/dto/create-image.dto';
import { CreateVideoDto } from '@api/collections/videos/dto/create-video.dto';
import {
  GenerationHarnessController,
  UpdateGenerationHarnessSettingsDto,
} from '@api/services/harness/generation-harness.controller';
import type { GenerationHarnessSettingsService } from '@api/services/harness/generation-harness-settings.service';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';

it('saves the setting as the signed-in person', async () => {
  const controller = new GenerationHarnessController({
    set: async (organizationId: string, actorUserId: string) => ({
      actorUserId,
      organizationId,
    }),
  } as unknown as GenerationHarnessSettingsService);

  await expect(
    controller.set(
      { id: 'user-1', organizationId: 'org-1' } as AuthenticatedUser,
      { isEnabled: false, scope: 'organization' },
    ),
  ).resolves.toEqual({ actorUserId: 'user-1', organizationId: 'org-1' });
});

describe('Generation harness strict inputs', () => {
  it.each([true, false, null])('accepts preference %s', async (isEnabled) => {
    const errors = await validate(
      plainToInstance(UpdateGenerationHarnessSettingsDto, {
        scope: 'organization',
        isEnabled,
      }),
    );
    expect(errors).toEqual([]);
  });

  it.each(['true', 'false', 1, undefined])(
    'rejects preference %s',
    async (isEnabled) => {
      const errors = await validate(
        plainToInstance(UpdateGenerationHarnessSettingsDto, {
          scope: 'organization',
          isEnabled,
        }),
      );
      expect(errors.some((error) => error.property === 'isEnabled')).toBe(true);
    },
  );

  it.each([
    {
      name: 'image',
      create: (value: unknown) => plainToInstance(CreateImageDto, value),
    },
    {
      name: 'video',
      create: (value: unknown) => plainToInstance(CreateVideoDto, value),
    },
  ])(
    'rejects string and null per-call overrides for $name',
    async ({ create }) => {
      for (const harness of ['false', null, 1]) {
        const errors = await validate(create({ text: 'prompt', harness }));
        expect(errors.some((error) => error.property === 'harness')).toBe(true);
      }
      for (const harness of [true, false, undefined]) {
        const errors = await validate(create({ text: 'prompt', harness }));
        expect(errors.some((error) => error.property === 'harness')).toBe(
          false,
        );
      }
    },
  );
});
