import { CreateAvatarVideoDto } from '@api/collections/videos/dto/create-avatar-video.dto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

describe('CreateAvatarVideoDto', () => {
  it.each([undefined, 'cover', 'contain'])('accepts fit %s', async (fit) => {
    expect(
      await validate(plainToInstance(CreateAvatarVideoDto, { fit })),
    ).toEqual([]);
  });

  it('rejects unsupported framing', async () => {
    const dto = plainToInstance(CreateAvatarVideoDto, { fit: 'stretch' });
    expect((await validate(dto)).map((error) => error.property)).toEqual([
      'fit',
    ]);
  });
});
