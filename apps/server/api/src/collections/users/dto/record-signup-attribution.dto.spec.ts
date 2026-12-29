import { RecordSignupAttributionDto } from '@api/collections/users/dto/record-signup-attribution.dto';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { describe, expect, it } from 'vitest';

describe('RecordSignupAttributionDto', () => {
  // `ValidationPipe.transform` is typed `unknown`; the metatype above is what
  // the pipe actually builds, so the spec reads the DTO's own fields.
  const transform = async (
    value: Record<string, unknown>,
  ): Promise<RecordSignupAttributionDto> =>
    (await new ValidationPipe().transform(value, {
      metatype: RecordSignupAttributionDto,
      type: 'body',
    })) as RecordSignupAttributionDto;

  it('normalizes values and strips undeclared fields', async () => {
    await expect(
      transform({
        email: 'someone@example.com',
        landingPath: '/use-cases/creators?email=a',
        referrerDomain: 'https://www.Google.com/search',
        utmSource: ' ChatGPT ',
      }),
    ).resolves.toEqual({
      landingPath: '/use-cases/creators',
      referrerDomain: 'google.com',
      utmSource: 'chatgpt',
    });
  });

  it('keeps a public creator page and drops a private link under it', async () => {
    const publicPage = await transform({
      landingPath: '/@genfeedai/articles/launch-week?ref=a',
    });
    const inviteLink = await transform({
      landingPath: '/@genfeedai/invite/secret-key',
    });

    expect(publicPage.landingPath).toBe('/@genfeedai/articles/launch-week');
    expect(inviteLink.landingPath).toBeUndefined();
  });

  it.each([
    '/u/acme/invite/key',
    '/creator-profile/acme/invite/key',
    '/christmas/film/key',
    '/de/christmas/photos/key',
    '/fr/wedding/film/key',
    '/wedding/thanks',
  ])('drops the private path %s and keeps the rest', async (landingPath) => {
    const dto = await transform({ landingPath, utmSource: 'google' });

    expect(dto.landingPath).toBeUndefined();
    expect(dto.utmSource).toBe('google');
  });

  it('drops an unusable value instead of rejecting the attribution', async () => {
    const dto = await transform({
      landingPath: 'https://evil.test/',
      utmCampaign: '<script>',
      utmMedium: 42,
      utmSource: 'google',
    });

    expect(dto).toMatchObject({ utmSource: 'google' });
    expect(dto.landingPath).toBeUndefined();
    expect(dto.utmCampaign).toBeUndefined();
    expect(dto.utmMedium).toBeUndefined();
  });
});
