import {
  brandPromptLabel,
  emptyStyleToNull,
  optionalBrandString,
} from './video-generation-model.util';

describe('emptyStyleToNull', () => {
  it('stores a blank style as null and otherwise preserves the value', () => {
    expect(emptyStyleToNull('')).toBeNull();
    expect(emptyStyleToNull('cinematic')).toBe('cinematic');
    expect(emptyStyleToNull(undefined)).toBeUndefined();
  });
});

describe('brand prompt fields', () => {
  it('converts nullish brand strings and defaults the label', () => {
    expect(optionalBrandString(null)).toBeUndefined();
    expect(optionalBrandString('desc')).toBe('desc');
    expect(brandPromptLabel(undefined)).toBe('Brand');
    expect(brandPromptLabel('Acme')).toBe('Acme');
  });
});
