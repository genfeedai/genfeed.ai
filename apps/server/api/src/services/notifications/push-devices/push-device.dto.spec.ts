import { RegisterPushDeviceDto } from '@api/services/notifications/push-devices/dto/push-device.dto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

const appleToken = 'a1'.repeat(32);

async function rejectedFields(body: Record<string, unknown>) {
  const errors = await validate(plainToInstance(RegisterPushDeviceDto, body));
  return errors.map(({ property }) => property);
}

describe('RegisterPushDeviceDto', () => {
  it('accepts an Apple device token', async () => {
    await expect(
      rejectedFields({ platform: 'ios', token: appleToken }),
    ).resolves.toEqual([]);
  });

  it('rejects tokens and platforms Apple cannot deliver to', async () => {
    await expect(
      rejectedFields({ platform: 'ios', token: 'ExponentPushToken[abc]' }),
    ).resolves.toEqual(['token']);
    await expect(
      rejectedFields({ platform: 'ios', token: `${appleToken}/../x` }),
    ).resolves.toEqual(['token']);
    await expect(
      rejectedFields({ platform: 'android', token: appleToken }),
    ).resolves.toEqual(['platform']);
  });
});
