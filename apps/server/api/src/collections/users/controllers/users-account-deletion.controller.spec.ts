import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { UsersAccountDeletionController } from '@api/collections/users/controllers/users-account-deletion.controller';
import type { UsersService } from '@api/collections/users/services/users.service';
import { ForbiddenException } from '@nestjs/common';

describe('UsersAccountDeletionController', () => {
  const requested: string[] = [];
  const controller = new UsersAccountDeletionController({
    requestAccountDeletion: async (userId: string) => {
      requested.push(userId);
      return { requested: true };
    },
  } as unknown as UsersService);
  const person = { id: 'person', userId: 'person' } as AuthenticatedUser;

  beforeEach(() => {
    requested.length = 0;
  });

  it('takes the request of the signed-in person', async () => {
    expect(await controller.requestAccountDeletion(person)).toEqual({
      requested: true,
    });
    expect(requested).toEqual(['person']);
  });

  it.each([
    ['an API key', { isApiKey: true }],
    ['a key id', { apiKeyId: 'key' }],
    ['an agent connection', { mcpAccessMode: 'full' }],
    ['no user', { userId: undefined }],
  ])('refuses %s', async (_name, caller) => {
    await expect(
      controller.requestAccountDeletion({
        ...person,
        ...caller,
      } as AuthenticatedUser),
    ).rejects.toThrow(ForbiddenException);
    expect(requested).toEqual([]);
  });
});
