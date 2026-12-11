import { UpdateModelDto } from '@api/collections/models/dto/update-model.dto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

describe('UpdateModelDto', () => {
  it('should be defined', () => {
    expect(UpdateModelDto).toBeDefined();
  });

  describe('validation', () => {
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
