import { UpdateModelDto } from '@api/collections/models/dto/update-model.dto';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

describe('UpdateModelDto', () => {
  it('should be defined', () => {
    expect(UpdateModelDto).toBeDefined();
  });

  describe('validation', () => {
    it('keeps a speech capability correction on approval and rejects a string flag', async () => {
      const pipe = new ValidationPipe();
      const approve = (hasSpeech: unknown) =>
        pipe.transform(
          { reviewStatus: 'approved', hasSpeech },
          { metatype: UpdateModelDto, type: 'body' },
        );
      await expect(approve(true)).resolves.toMatchObject({
        reviewStatus: 'approved',
        hasSpeech: true,
      });
      await expect(approve('false')).rejects.toMatchObject({ status: 400 });
    });

    it('should create an instance', () => {
      const dto = new UpdateModelDto();
      expect(dto).toBeInstanceOf(UpdateModelDto);
    });
  });
});

describe('UpdateModelDto strengths', () => {
  const validateStrengths = async (recommendedFor: unknown) =>
    validate(plainToInstance(UpdateModelDto, { recommendedFor }));

  it('accepts strengths from the router vocabulary', async () => {
    expect(await validateStrengths(['portrait', 'text-rendering'])).toEqual([]);
  });

  it('accepts an empty list, which clears every strength', async () => {
    expect(await validateStrengths([])).toEqual([]);
  });

  it('rejects a strength the router does not know', async () => {
    expect(await validateStrengths(['portrait', 'sunset'])).toHaveLength(1);
  });
});
