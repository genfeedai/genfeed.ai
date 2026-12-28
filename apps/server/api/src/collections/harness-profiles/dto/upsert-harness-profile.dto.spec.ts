import 'reflect-metadata';
import { UpdateHarnessProfileDto } from '@api/collections/harness-profiles/dto/update-harness-profile.dto';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';

const errorsFor = (platformRules: unknown) =>
  validate(plainToInstance(UpdateHarnessProfileDto, { platformRules }));

describe('platform rules of a harness profile', () => {
  it('accepts rules that name known platforms', async () => {
    await expect(
      errorsFor({
        guardrails: [{ platforms: ['linkedin', 'threads'], text: 'No emoji' }],
      }),
    ).resolves.toEqual([]);
  });

  it.each([
    ['an unknown platform', { platforms: ['myspace'], text: 'No emoji' }],
    ['no platform', { platforms: [], text: 'No emoji' }],
    ['no text', { platforms: ['linkedin'], text: '' }],
  ])('refuses a rule with %s', async (_reason, rule) => {
    await expect(errorsFor({ guardrails: [rule] })).resolves.toHaveLength(1);
  });
});

it('ignores the page-level platforms a page opened before the release still sends', async () => {
  const saved = await new ValidationPipe().transform(
    { guardrails: ['No hype'], platforms: ['linkedin'], scope: 'founder' },
    { metatype: UpdateHarnessProfileDto, type: 'body' },
  );

  expect(saved).toMatchObject({ guardrails: ['No hype'], scope: 'founder' });
  expect(saved).not.toHaveProperty('platforms');
});
