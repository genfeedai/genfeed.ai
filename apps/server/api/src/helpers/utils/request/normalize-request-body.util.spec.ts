import {
  isJsonApiBody,
  normalizeRequestBody,
} from '@api/helpers/utils/request/normalize-request-body.util';

describe('normalizeRequestBody', () => {
  it('flattens a JSON:API document to the fields a handler reads', () => {
    const body = {
      data: {
        attributes: { 'brand-id': 'brand-1', text: 'A lake' },
        type: 'image',
      },
    };

    expect(isJsonApiBody(body)).toBe(true);
    expect(normalizeRequestBody(body)).toMatchObject({
      brandId: 'brand-1',
      text: 'A lake',
    });
  });

  it.each([
    ['a plain body', { brandId: 'brand-1' }],
    ['a data field that is not a document', { data: { text: 'A lake' } }],
    ['a list', [{ brandId: 'brand-1' }]],
    ['no body', undefined],
  ])('returns %s unchanged', (_case, body) => {
    expect(isJsonApiBody(body)).toBe(false);
    expect(normalizeRequestBody(body)).toBe(body);
  });
});
