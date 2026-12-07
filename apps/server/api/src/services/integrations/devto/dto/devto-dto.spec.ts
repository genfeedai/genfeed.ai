import { ConnectDevtoDto } from '@api/services/integrations/devto/dto/connect-devto.dto';
import { UpdateDevtoArticleDto } from '@api/services/integrations/devto/dto/update-devto-article.dto';
import { testId } from '@helpers/testing/test-id.helper';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

describe('dev.to request DTOs', () => {
  it('accepts a connect body with a key and a brand', async () => {
    const dto = plainToInstance(ConnectDevtoDto, {
      apiKey: 'key',
      brandId: testId('brand'),
    });

    expect(await validate(dto)).toEqual([]);
  });

  it('rejects a connect body whose key is not a string or whose brand id is malformed', async () => {
    const dto = plainToInstance(ConnectDevtoDto, {
      apiKey: { nested: true },
      brandId: 'not an id',
    });

    const errors = await validate(dto);

    expect(errors.map((error) => error.property).sort()).toEqual([
      'apiKey',
      'brandId',
    ]);
  });

  it('takes an article update with only the fields that change', async () => {
    const dto = plainToInstance(UpdateDevtoArticleDto, {
      credentialId: testId('credential'),
      title: 'New title',
    });

    expect(await validate(dto)).toEqual([]);
  });

  it('rejects an article update without a credential or with a non-string title', async () => {
    const dto = plainToInstance(UpdateDevtoArticleDto, { title: 42 });

    const errors = await validate(dto);

    expect(errors.map((error) => error.property).sort()).toEqual([
      'credentialId',
      'title',
    ]);
  });
});
