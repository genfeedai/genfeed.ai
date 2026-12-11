import { InviteMemberDto } from '@api/collections/members/dto/invite-member.dto';
import { testId } from '@helpers/testing/test-id.helper';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

async function invalidFields(input: Record<string, unknown>) {
  const errors = await validate(plainToInstance(InviteMemberDto, input));
  return errors.map((error) => error.property);
}

describe('InviteMemberDto', () => {
  it('should be defined', () => {
    expect(InviteMemberDto).toBeDefined();
  });

  describe('validation', () => {
    it('should create an instance', () => {
      const dto = new InviteMemberDto();
      expect(dto).toBeInstanceOf(InviteMemberDto);
    });

    it('accepts an invitation with no brands', async () => {
      await expect(invalidFields({ email: 'a@b.com' })).resolves.toEqual([]);
    });

    it('accepts entity ids as the invited brands', async () => {
      await expect(
        invalidFields({
          brandIds: [testId('brand-a'), testId('brand-b')],
          email: 'a@b.com',
        }),
      ).resolves.toEqual([]);
    });

    it('refuses brands that are not a list of entity ids', async () => {
      await expect(
        invalidFields({ brandIds: 'brand-a', email: 'a@b.com' }),
      ).resolves.toEqual(['brandIds']);
      await expect(
        invalidFields({ brandIds: ['not an id!'], email: 'a@b.com' }),
      ).resolves.toEqual(['brandIds']);
    });
  });
});
