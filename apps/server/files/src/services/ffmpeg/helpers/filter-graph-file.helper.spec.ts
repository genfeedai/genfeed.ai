import { filterGraphFileOption } from '@files/services/ffmpeg/helpers/filter-graph-file.helper';
import { describe, expect, it } from 'vitest';

describe('filterGraphFileOption', () => {
  it.each([
    ['5.1.9-0+deb12u1', '-filter_complex_script'],
    ['6.1.1-3ubuntu5', '-filter_complex_script'],
    ['7.1.6-0+deb13u1', '-/filter_complex'],
    ['n7.1', '-/filter_complex'],
    ['9.1', '-/filter_complex'],
    ['10.0', '-/filter_complex'],
    ['N-118000-gabcdef1234', '-/filter_complex'],
  ])('picks an option that ffmpeg %s has', (version, option) => {
    expect(
      filterGraphFileOption(
        `ffmpeg version ${version} Copyright (c) 2000-2026 the FFmpeg developers\nbuilt with gcc 14.2.0`,
      ),
    ).toBe(option);
  });
});
