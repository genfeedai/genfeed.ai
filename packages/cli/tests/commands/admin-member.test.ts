import { describe, expect, it, vi } from 'vitest';
import { adminCommand } from '../../src/commands/admin';

const { mockAddMember, mockPrint } = vi.hoisted(() => ({
  mockAddMember: vi.fn(),
  mockPrint: vi.fn(),
}));

vi.mock('../../src/operations/admin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/operations/admin')>()),
  addOrganizationMember: (organizationId: string, input: unknown) =>
    mockAddMember(organizationId, input),
}));

vi.mock('../../src/ui/theme', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/ui/theme')>()),
  print: (value?: unknown) => mockPrint(value),
}));

const ARGUMENTS = [
  'member',
  'add',
  '--org',
  'org-1',
  '--email',
  'design@example.com',
  '--role',
  'member',
  '--brand',
  'brand-1',
  'brand-2',
];

describe('admin member add', () => {
  it('shows the chosen brands, then sends them with the member', async () => {
    mockAddMember.mockResolvedValue({
      isMemberCreated: true,
      isUserCreated: true,
      memberId: 'member-1',
      organizationId: 'org-1',
      roleKey: 'member',
      userId: 'user-1',
    });

    await adminCommand.parseAsync(ARGUMENTS, { from: 'user' });

    expect(mockAddMember).not.toHaveBeenCalled();
    expect(mockPrint.mock.calls.flat().join('\n')).toContain('brand-1, brand-2');

    await adminCommand.parseAsync([...ARGUMENTS, '--yes'], { from: 'user' });

    expect(mockAddMember).toHaveBeenCalledWith(
      'org-1',
      expect.objectContaining({ brandIds: ['brand-1', 'brand-2'] })
    );
  });
});
