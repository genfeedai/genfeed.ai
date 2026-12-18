import 'reflect-metadata';

import {
  CreateAgentStrategyDto,
  WorkflowInputOverrideDto,
} from '@api/collections/agent-strategies/dto/create-agent-strategy.dto';
import { UpdateAgentStrategyDto } from '@api/collections/agent-strategies/dto/update-agent-strategy.dto';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { Platform } from '@genfeedai/contracts';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';

describe('WorkflowInputOverrideDto', () => {
  it('accepts scalar override values', async () => {
    for (const value of ['cta', 3, false]) {
      const dto = plainToInstance(WorkflowInputOverrideDto, {
        key: 'cta',
        value,
      });
      await expect(validate(dto)).resolves.toEqual([]);
    }
  });

  it('rejects nested override values', async () => {
    const dto = plainToInstance(WorkflowInputOverrideDto, {
      key: 'cta',
      value: { nested: true },
    });
    const errors = await validate(dto);
    expect(errors[0]?.constraints).toMatchObject({
      isScalarWorkflowOverride:
        'workflowInputOverrides.value must be a string, number, or boolean',
    });
  });
});

describe('CreateAgentStrategyDto', () => {
  it('requires a label and accepts a minimal payload', async () => {
    const missing = plainToInstance(CreateAgentStrategyDto, {});
    const missingErrors = await validate(missing);
    expect(missingErrors.some((error) => error.property === 'label')).toBe(
      true,
    );

    const dto = plainToInstance(CreateAgentStrategyDto, {
      label: 'Always-on clips',
      workflowInputOverrides: [{ key: 'cta', value: 'Follow' }],
    });
    await expect(validate(dto)).resolves.toEqual([]);
  });

  it('drops the removed auto-publish confidence threshold from older clients', async () => {
    const dto = await new ValidationPipe().transform(
      { autoPublishConfidenceThreshold: 0.8, label: 'Always-on clips' },
      { metatype: CreateAgentStrategyDto, type: 'body' },
    );

    expect(dto).toMatchObject({ label: 'Always-on clips' });
    expect(dto).not.toHaveProperty('autoPublishConfidenceThreshold');
  });

  it('accepts an empty skill list for brand-default inheritance', async () => {
    const dto = plainToInstance(CreateAgentStrategyDto, {
      label: 'Always-on clips',
      skillSlugs: [],
    });

    await expect(validate(dto)).resolves.toEqual([]);
  });

  it('rejects duplicate or blank skill slugs', async () => {
    const duplicate = plainToInstance(CreateAgentStrategyDto, {
      label: 'Always-on clips',
      skillSlugs: ['brand-voice', 'brand-voice'],
    });
    const blank = plainToInstance(CreateAgentStrategyDto, {
      label: 'Always-on clips',
      skillSlugs: ['   '],
    });

    expect(
      (await validate(duplicate)).some(
        (error) => error.property === 'skillSlugs',
      ),
    ).toBe(true);
    expect(
      (await validate(blank)).some((error) => error.property === 'skillSlugs'),
    ).toBe(true);
  });

  it('rejects null skill slugs instead of persisting malformed JSON', async () => {
    const createDto = plainToInstance(CreateAgentStrategyDto, {
      label: 'Always-on clips',
      skillSlugs: null,
    });
    const updateDto = plainToInstance(UpdateAgentStrategyDto, {
      skillSlugs: null,
    });

    expect(
      (await validate(createDto)).some(
        (error) => error.property === 'skillSlugs',
      ),
    ).toBe(true);
    expect(
      (await validate(updateDto)).some(
        (error) => error.property === 'skillSlugs',
      ),
    ).toBe(true);
  });
});

describe('CreateAgentStrategyDto platforms', () => {
  it('accepts canonical platform values', async () => {
    const dto = plainToInstance(CreateAgentStrategyDto, {
      platforms: Object.values(Platform),
    });
    expect(
      (await validate(dto)).filter((error) => error.property === 'platforms'),
    ).toEqual([]);
  });

  it.each([
    { platforms: ['linkedn'] },
    { platforms: ['LinkedIn'] },
    { platforms: [Platform.TWITTER, 'unknown'] },
  ])('rejects invalid platform values: %j', async ({ platforms }) => {
    const dto = plainToInstance(CreateAgentStrategyDto, { platforms });
    expect(
      (await validate(dto)).find((error) => error.property === 'platforms')
        ?.constraints,
    ).toHaveProperty('isEnum');
  });
});
