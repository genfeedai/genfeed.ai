import { CreateImageDto } from '@api/collections/images/dto/create-image.dto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

function entityId(index: number): string {
  return `c${String(index).padStart(8, '0')}`;
}

async function referencesErrorsFor(referenceCount: number) {
  const dto = plainToInstance(CreateImageDto, {
    references: Array.from({ length: referenceCount }, (_, i) => entityId(i)),
    text: 'a prompt',
  });
  const errors = await validate(dto);

  return errors.filter((error) => error.property === 'references');
}

describe('CreateImageDto', () => {
  it('accepts a whole credit limit, including zero, and rejects invalid ceilings', async () => {
    for (const limit of [0, 4, -1, 2.1, '4', null]) {
      const errors = await validate(
        plainToInstance(CreateImageDto, {
          text: 'photo',
          maximumImageCredits: limit,
        }),
      );
      expect(errors.some((e) => e.property === 'maximumImageCredits')).toBe(
        limit !== 4 && limit !== 0,
      );
    }
  });
  it('documents the active cloud default for image requests', () => {
    expect(
      Reflect.getMetadata(
        'swagger/apiModelProperties',
        CreateImageDto.prototype,
        'model',
      ),
    ).toMatchObject({ default: 'google/nano-banana-2.1' });
  });

  it('should be defined', () => {
    expect(CreateImageDto).toBeDefined();
  });

  describe('validation', () => {
    it('should create an instance', () => {
      const dto = new CreateImageDto();
      expect(dto).toBeInstanceOf(CreateImageDto);
    });

    it('accepts a boolean transparentBackground and rejects anything else', async () => {
      const errorsFor = async (value: unknown) =>
        (
          await validate(
            plainToInstance(CreateImageDto, {
              text: 'a prompt',
              transparentBackground: value,
            }),
          )
        ).filter((error) => error.property === 'transparentBackground');

      expect(await errorsFor(true)).toEqual([]);
      expect(await errorsFor('yes')).toHaveLength(1);
    });

    it('takes a single-line brand headline and rejects a long or broken one', async () => {
      const errorsFor = async (brandLayer: unknown) =>
        (
          await validate(
            plainToInstance(CreateImageDto, { brandLayer, text: 'a prompt' }),
          )
        ).filter((error) => error.property === 'brandLayer');

      expect(
        await errorsFor({ headline: 'Ouvert dimanche', logo: true }),
      ).toEqual([]);
      expect(await errorsFor({ headline: 'a'.repeat(121) })).toHaveLength(1);
      expect(await errorsFor({ headline: 'one\ntwo' })).toHaveLength(1);
      expect(await errorsFor({ logo: 'yes' })).toHaveLength(1);
    });

    it('accepts a references array at the maximum size', async () => {
      expect(await referencesErrorsFor(10)).toEqual([]);
    });

    it('rejects a references array over the maximum size', async () => {
      const referencesErrors = await referencesErrorsFor(11);

      expect(referencesErrors).toHaveLength(1);
      expect(referencesErrors[0]?.constraints).toHaveProperty(
        'imageReferenceCount',
      );
    });
  });
});
