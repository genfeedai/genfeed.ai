import { CreateLibraryElementDto } from '@api/collections/library-elements/dto/create-library-element.dto';
import { UpdateLibraryElementDto } from '@api/collections/library-elements/dto/update-library-element.dto';
import { LibraryElementType } from '@genfeedai/contracts';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

const VALID_ELEMENT = {
  handle: 'paris-loft',
  label: 'Paris loft',
  type: LibraryElementType.LOCATION,
};

async function rejectedFields(
  dto: CreateLibraryElementDto | UpdateLibraryElementDto,
): Promise<string[]> {
  const errors = await validate(dto, {
    forbidNonWhitelisted: true,
    whitelist: true,
  });
  return errors.map((error) => error.property);
}

const createWith = (input: Record<string, unknown>) =>
  plainToInstance(CreateLibraryElementDto, { ...VALID_ELEMENT, ...input });
const updateWith = (input: Record<string, unknown>) =>
  plainToInstance(UpdateLibraryElementDto, input);

describe('Library element DTO validation (#7374)', () => {
  it.each(['', '   ', '\t\n'])('rejects the blank name %j', async (label) => {
    expect(await rejectedFields(createWith({ label }))).toEqual(['label']);
    expect(await rejectedFields(updateWith({ label }))).toEqual(['label']);
  });

  it('trims the name before it checks its length', async () => {
    const label = `  ${'a'.repeat(120)}  `;

    const created = createWith({ label });
    const updated = updateWith({ label });

    expect(await rejectedFields(created)).toEqual([]);
    expect(await rejectedFields(updated)).toEqual([]);
    expect(created.label).toBe('a'.repeat(120));
    expect(updated.label).toBe('a'.repeat(120));
  });

  it.each([
    'label',
    'handle',
    'type',
    'availability',
    'referenceIngredientIds',
  ])('rejects a null %s instead of ignoring it', async (field) => {
    expect(await rejectedFields(createWith({ [field]: null }))).toEqual([
      field,
    ]);
    expect(await rejectedFields(updateWith({ [field]: null }))).toEqual([
      field,
    ]);
  });

  it('accepts a null description and an update that omits every field', async () => {
    const cleared = updateWith({ description: null });

    expect(await rejectedFields(cleared)).toEqual([]);
    expect(cleared.description).toBeNull();
    expect(await rejectedFields(createWith({ description: null }))).toEqual([]);
    expect(await rejectedFields(updateWith({}))).toEqual([]);
  });
});
