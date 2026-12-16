import path from 'node:path';
import { resolveFontFile } from '@files/helpers/utils/font/font-file.util';
import { readFontDisplayName } from '@files/helpers/utils/font/font-name.util';

describe('readFontDisplayName', () => {
  it('joins the family and style of a static TTF', () => {
    expect(readFontDisplayName(resolveFontFile('INTER_BOLD'))).toBe(
      'Inter Bold',
    );
    expect(readFontDisplayName(resolveFontFile('MONTSERRAT_BLACK'))).toBe(
      'Montserrat Black',
    );
  });

  it.each([
    ['FRAUNCES', 'Fraunces'],
    ['DM_SANS', 'DM Sans'],
    ['DM_SANS_BOLD', 'DM Sans Bold'],
  ])('reads the name the renderer asks for from %s', (font, name) => {
    expect(readFontDisplayName(resolveFontFile(font))).toBe(name);
  });

  it('leaves a regular style off the name', () => {
    expect(readFontDisplayName(resolveFontFile('ANTON'))).toBe('Anton');
  });

  it('returns null for a file that is not a font', () => {
    expect(readFontDisplayName(path.resolve(__filename))).toBeNull();
    expect(readFontDisplayName('/nonexistent/font.ttf')).toBeNull();
  });
});
