import { DefaultModelFieldsService } from '@api/collections/models/services/default-model-fields.service';
import { UpdateOrganizationSettingDto } from '@api/collections/organization-settings/dto/update-organization-setting.dto';
import { UpdateSettingDto } from '@api/collections/settings/dto/update-setting.dto';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import {
  OrganizationSettingSerializer,
  SettingSerializer,
} from '@genfeedai/serializers';

const platformModels = [
  { category: 'image', key: 'provider/image' },
  { category: 'image-edit', key: 'provider/image-edit' },
  { category: 'text', key: 'provider/text' },
  { capabilities: ['brand-ocr'], category: 'text', key: 'provider/ocr' },
  {
    capabilities: ['brand-detection'],
    category: 'text',
    key: 'provider/boxes',
  },
  { category: 'video', key: 'provider/video' },
  { category: 'voice', key: MODEL_KEYS.ELEVENLABS_V4 },
  { category: 'voice', key: MODEL_KEYS.HEYGEN_AVATAR },
];
const ownModel = { category: 'image', key: 'org-1/trained' };

describe('DefaultModelFieldsService', () => {
  const service = new DefaultModelFieldsService({
    findAvailableModels: async ({
      organizationId,
    }: {
      organizationId: string;
    }) =>
      organizationId === 'org-1'
        ? [...platformModels, ownModel]
        : platformModels,
  } as never);
  const validate = (
    changes: Record<string, unknown>,
    stored: Record<string, unknown> | null = null,
    organizationId = 'org-1',
  ) => service.validate({ changes, organizationId, stored });

  it('accepts available models of the right type', async () => {
    await expect(
      validate({
        defaultImageEditModel: 'provider/image-edit',
        defaultImageModel: 'provider/image',
        defaultImageToVideoModel: 'provider/video',
        defaultModel: 'provider/text',
        defaultVideoModel: 'provider/video',
        defaultVoiceModel: MODEL_KEYS.ELEVENLABS_V4,
        label: 'Not a model',
      }),
    ).resolves.toBeUndefined();
  });

  it.each([
    ['defaultImageModel', 'provider/gone', 'image'],
    ['defaultImageModel', 'provider/image-edit', 'image'],
    ['defaultImageEditModel', 'provider/image', 'image-edit'],
    ['defaultVoiceModel', MODEL_KEYS.HEYGEN_AVATAR, 'voice'],
    ['defaultModelReview', 'provider/image', 'text'],
    ['defaultMusicModel', 'provider/video', 'music'],
  ])('refuses %s "%s"', async (field, key, category) => {
    await expect(validate({ [field]: key })).rejects.toMatchObject({
      message: `${field} "${key}" is not an available ${category} model`,
      status: 400,
    });
  });

  it.each([
    ['defaultImageModel', 'choice:hd'],
    ['defaultImageToVideoModel', 'choice:cinematic'],
    ['defaultVoiceModel', 'choice:draft'],
    ['defaultCopywritingModel', 'choice:finished'],
    ['defaultRewritingModel', 'choice:draft'],
  ])('accepts a result for %s: %s', async (field, value) => {
    await expect(validate({ [field]: value })).resolves.toBeUndefined();
  });

  it.each([
    ['defaultImageModel', 'choice:cinematic'],
    ['defaultImageModel', 'choice:'],
    ['defaultImageEditModel', 'choice:hd'],
    ['defaultMusicModel', 'choice:hd'],
    ['defaultModel', 'choice:deep'],
  ])('refuses a result %s cannot make: %s', async (field, value) => {
    await expect(validate({ [field]: value })).rejects.toMatchObject({
      status: 400,
    });
  });

  it("refuses another organization's model", async () => {
    const changes = { defaultImageModel: ownModel.key };

    await expect(validate(changes)).resolves.toBeUndefined();
    await expect(validate(changes, null, 'org-2')).rejects.toMatchObject({
      status: 400,
    });
  });

  it.each([
    {
      scope: 'organization',
      serializer: OrganizationSettingSerializer,
      metatype: UpdateOrganizationSettingDto,
    },
    {
      scope: 'personal',
      serializer: SettingSerializer,
      metatype: UpdateSettingDto,
    },
  ])(
    'preserves $scope clears through request serialization and validation',
    async ({ serializer, metatype }) => {
      const clears = { defaultImageModel: null, defaultVideoModel: null };
      const body = JSON.parse(JSON.stringify(serializer.serialize(clears)));
      const changes = await new ValidationPipe().transform(body, {
        metatype,
        type: 'body',
      });
      expect(changes).toMatchObject(clears);
      expect(changes).not.toHaveProperty('defaultMusicModel', null);
      await expect(
        validate(changes as Record<string, unknown>, {
          defaultImageModel: 'retired/image',
          defaultVideoModel: 'retired/video',
        }),
      ).resolves.toBeUndefined();
    },
  );

  it.each([null, '', undefined])('lets %o clear a default', async (value) => {
    await expect(
      validate({ defaultImageModel: value }, { defaultImageModel: 'a/b' }),
    ).resolves.toBeUndefined();
  });

  it('keeps a stored default whose model was retired, but not a new one', async () => {
    const stored = { defaultImageModel: 'provider/gone' };

    await expect(
      validate({ defaultImageModel: 'provider/gone' }, stored),
    ).resolves.toBeUndefined();
    await expect(
      validate({ defaultVideoModel: 'provider/gone' }, stored),
    ).rejects.toMatchObject({ status: 400 });
  });

  it.each([
    'defaultCopywritingModel',
    'defaultRewritingModel',
    'defaultModel',
    'defaultModelReview',
    'defaultModelUpdate',
  ])('refuses an image reader as %s', async (field) => {
    for (const key of ['provider/ocr', 'provider/boxes']) {
      await expect(validate({ [field]: key })).rejects.toMatchObject({
        message: `${field} "${key}" is not an available text model`,
        status: 400,
      });
    }
  });

  it('lets other settings save over an image reader saved earlier', async () => {
    await expect(
      validate(
        {
          defaultCopywritingModel: 'provider/ocr',
          defaultImageModel: 'provider/image',
        },
        { defaultCopywritingModel: 'provider/ocr' },
      ),
    ).resolves.toBeUndefined();
  });

  it('refuses a newly picked image reader where unlisted keys are allowed', async () => {
    const check = (keys: string[], stored: string[] = []) =>
      service.assertCanWriteText({ keys, organizationId: 'org-1', stored });

    await expect(check(['provider/ocr'])).rejects.toMatchObject({
      status: 400,
    });
    await expect(check(['vendor/unlisted'])).resolves.toBeUndefined();
    await expect(
      check(['provider/ocr'], ['provider/ocr']),
    ).resolves.toBeUndefined();
  });
});
