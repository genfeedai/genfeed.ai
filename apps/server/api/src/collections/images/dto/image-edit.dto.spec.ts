import { ImageEditDto } from '@api/collections/images/dto/image-edit.dto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

const refused = async (body: object) =>
  (await validate(plainToInstance(ImageEditDto, body))).map(
    ({ property }) => property,
  );

describe('ImageEditDto', () => {
  it.each(['Foreground', 'Background', 'All', 'None'])(
    'accepts the subject detection %s',
    async (subjectDetection) => {
      expect(await refused({ subjectDetection })).toEqual([]);
    },
  );

  it('refuses settings Topaz does not know', async () => {
    expect(
      await refused({ subjectDetection: 'Sky', upscaleFactor: '8x' }),
    ).toEqual(expect.arrayContaining(['subjectDetection', 'upscaleFactor']));
  });
});
