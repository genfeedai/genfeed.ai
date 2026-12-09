import { UpdateRoleDto } from '@api/collections/roles/dto/update-role.dto';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';

describe('UpdateRoleDto', () => {
  it('should be defined', () => {
    expect(UpdateRoleDto).toBeDefined();
  });

  describe('validation', () => {
    it('should create an instance', () => {
      const dto = new UpdateRoleDto();
      expect(dto).toBeInstanceOf(UpdateRoleDto);
    });

    it('drops a role key sent on update', async () => {
      const result = (await new ValidationPipe().transform(
        { key: 'owner', label: 'Owner' },
        { metatype: UpdateRoleDto, type: 'body' },
      )) as Record<string, unknown>;

      expect(result.label).toBe('Owner');
      expect(result).not.toHaveProperty('key');
    });
  });
});
