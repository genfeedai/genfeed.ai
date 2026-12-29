import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { UsersRelationshipsController } from '@api/collections/users/controllers/users-relationships.controller';
import type { UsersService } from '@api/collections/users/services/users.service';
import { ForbiddenException } from '@nestjs/common';

describe('UsersRelationshipsController account deletion', () => {
  const unused = {} as never;
  const requested: string[] = [];
  const controller = new UsersRelationshipsController(
    unused,
    {
      requestAccountDeletion: async (userId: string) => {
        requested.push(userId);
        return { requested: true };
      },
    } as unknown as UsersService,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
  );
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
