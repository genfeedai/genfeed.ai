import { CreditEstimateQueryDto } from '@api/collections/workflows/dto/execute-workflow.dto';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

const pipe = new ValidationPipe({
  forbidNonWhitelisted: true,
  transform: true,
  whitelist: true,
});

const parse = (query: Record<string, unknown>) =>
  pipe.transform(query, { metatype: CreditEstimateQueryDto, type: 'query' });

describe('CreditEstimateQueryDto runId', () => {
  it('keeps the saved run whose inputs are priced', async () => {
    const runId = '550e8400-e29b-41d4-a716-446655440003';

    await expect(parse({ runId })).resolves.toMatchObject({ runId });
  });

  it('prices the workflow itself when no run is named', async () => {
    await expect(parse({})).resolves.toEqual({});
  });

  it.each([{ runId: 'invalid' }, { runId: '' }, { runId: ['a', 'b'] }])(
    'rejects a malformed run id: $runId',
    async (query) => {
      await expect(parse(query)).rejects.toBeInstanceOf(BadRequestException);
    },
  );
});
