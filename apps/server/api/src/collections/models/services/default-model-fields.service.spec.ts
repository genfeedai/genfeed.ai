import { DefaultModelFieldsService } from '@api/collections/models/services/default-model-fields.service';

const platformModels = [
  { category: 'image', key: 'provider/image' },
  { category: 'image-edit', key: 'provider/image-edit' },
  { category: 'text', key: 'provider/text' },
  { category: 'video', key: 'provider/video' },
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
        defaultImageModel: 'provider/image',
        defaultImageToVideoModel: 'provider/video',
        defaultModel: 'provider/text',
        defaultVideoModel: 'provider/video',
        label: 'Not a model',
      }),
    ).resolves.toBeUndefined();
  });

  it.each([
    ['defaultImageModel', 'provider/gone', 'image'],
    ['defaultImageModel', 'provider/image-edit', 'image'],
    ['defaultModelReview', 'provider/image', 'text'],
    ['defaultMusicModel', 'provider/video', 'music'],
  ])('refuses %s "%s"', async (field, key, category) => {
    await expect(validate({ [field]: key })).rejects.toMatchObject({
      message: `${field} "${key}" is not an available ${category} model`,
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
});
