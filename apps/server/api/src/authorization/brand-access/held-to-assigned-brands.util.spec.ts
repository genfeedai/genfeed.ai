import { isHeldToAssignedBrands } from '@api/authorization/brand-access/held-to-assigned-brands.util';
import { MemberRole } from '@genfeedai/contracts';

const runtime = vi.hoisted(() => ({ cloud: true }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => runtime.cloud,
}));

const exempt = [MemberRole.OWNER, MemberRole.ADMIN];
const held = [
  MemberRole.CREATOR,
  MemberRole.ANALYTICS,
  MemberRole.USER,
  MemberRole.SUPPORT,
];

describe('isHeldToAssignedBrands', () => {
  it.each(exempt)('never holds a %s', (role) => {
    for (const cloud of [true, false]) {
      runtime.cloud = cloud;
      for (const count of [0, 1, 3]) {
        expect(isHeldToAssignedBrands(role, count)).toBe(false);
      }
    }
  });

  it.each(held)('holds a hosted %s with any number of brands', (role) => {
    runtime.cloud = true;
    for (const count of [0, 1, 3]) {
      expect(isHeldToAssignedBrands(role, count)).toBe(true);
    }
  });

  it.each(held)('holds a self-hosted %s once brands are assigned', (role) => {
    runtime.cloud = false;
    expect(isHeldToAssignedBrands(role, 0)).toBe(false);
    expect(isHeldToAssignedBrands(role, 1)).toBe(true);
    expect(isHeldToAssignedBrands(role, 3)).toBe(true);
  });
});
