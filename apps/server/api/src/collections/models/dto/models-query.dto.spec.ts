import { ModelsQueryDto } from '@api/collections/models/dto/models-query.dto';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { ModelCategory } from '@genfeedai/contracts';

describe('ModelsQueryDto', () => {
  it('should be defined', () => {
    expect(ModelsQueryDto).toBeDefined();
  });

  describe('validation', () => {
    it('should create an instance', () => {
      const dto = new ModelsQueryDto();
      expect(dto).toBeInstanceOf(ModelsQueryDto);
    });

    it('parses comma-separated categories', async () => {
      const dto = (await new ValidationPipe().transform(
        { categories: 'image, image-edit,image-upscale' },
        { metatype: ModelsQueryDto, type: 'query' },
      )) as ModelsQueryDto;

      expect(dto.categories).toEqual([
        ModelCategory.IMAGE,
        ModelCategory.IMAGE_EDIT,
        ModelCategory.IMAGE_UPSCALE,
      ]);
    });

    it('rejects an unknown category in the list', async () => {
      await expect(
        new ValidationPipe().transform(
          { categories: 'image,not-a-category' },
          { metatype: ModelsQueryDto, type: 'query' },
        ),
      ).rejects.toThrow();
    });
  });
});

describe('provider multi-select', () => {
  it('parses providers before pagination', async () => {
    const dto = (await new ValidationPipe().transform(
      { providers: 'replicate,fal' },
      { metatype: ModelsQueryDto, type: 'query' },
    )) as ModelsQueryDto;
    expect(dto.providers).toEqual(['replicate', 'fal']);
  });
  it('rejects unknown providers', async () => {
    await expect(
      new ValidationPipe().transform(
        { providers: 'replicate,invalid' },
        { metatype: ModelsQueryDto, type: 'query' },
      ),
    ).rejects.toThrow();
  });
});

describe('lifecycle and system use filters', () => {
  it('parses comma-separated lifecycles and system use values', async () => {
    const dto = (await new ValidationPipe().transform(
      { lifecycles: 'RECOMMENDED, AVAILABLE', systemUse: 'upgrade,none' },
      { metatype: ModelsQueryDto, type: 'query' },
    )) as ModelsQueryDto;

    expect(dto.lifecycles).toEqual(['RECOMMENDED', 'AVAILABLE']);
    expect(dto.systemUse).toEqual(['upgrade', 'none']);
  });

  it('rejects an unknown lifecycle or system use value', async () => {
    await expect(
      new ValidationPipe().transform(
        { lifecycles: 'ARCHIVED' },
        { metatype: ModelsQueryDto, type: 'query' },
      ),
    ).rejects.toThrow();
    await expect(
      new ValidationPipe().transform(
        { systemUse: 'sometimes' },
        { metatype: ModelsQueryDto, type: 'query' },
      ),
    ).rejects.toThrow();
  });
});
