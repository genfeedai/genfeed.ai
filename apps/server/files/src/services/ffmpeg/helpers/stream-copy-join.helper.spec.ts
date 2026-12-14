import { canJoinByStreamCopy } from '@files/services/ffmpeg/helpers/stream-copy-join.helper';
import type {
  FFprobeData,
  FFprobeStream,
} from '@files/shared/interfaces/ffmpeg.interfaces';

const SEGMENT: FFprobeStream = {
  avg_frame_rate: '30/1',
  codec_long_name: 'H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10',
  codec_name: 'h264',
  codec_type: 'video',
  has_b_frames: 2,
  height: 1920,
  index: 0,
  level: 40,
  pix_fmt: 'yuv420p',
  profile: 'High',
  r_frame_rate: '30/1',
  time_base: '1/15360',
  width: 1080,
};

const segment = (overrides: Partial<FFprobeStream> = {}): FFprobeData =>
  ({ format: {}, streams: [{ ...SEGMENT, ...overrides }] }) as FFprobeData;

describe('canJoinByStreamCopy', () => {
  it('accepts segments that were encoded alike', () => {
    expect(canJoinByStreamCopy([segment(), segment(), segment()])).toBe(true);
  });

  it('ignores the average rate, which a short segment rounds differently', () => {
    expect(
      canJoinByStreamCopy([segment(), segment({ avg_frame_rate: '450/17' })]),
    ).toBe(true);
  });

  it.each<[string, Partial<FFprobeStream>]>([
    ['size', { height: 1080, width: 1920 }],
    ['codec', { codec_name: 'hevc' }],
    ['pixel format', { pix_fmt: 'yuv420p10le' }],
    ['frame rate', { r_frame_rate: '24/1' }],
    ['timebase', { time_base: '1/12288' }],
    ['profile', { profile: 'Main' }],
    ['level', { level: 51 }],
    ['pixel shape', { sample_aspect_ratio: '4:3' }],
    ['colour range', { color_range: 'pc' }],
    ['rotation tag', { tags: { rotate: '90' } }],
    ['display matrix', { side_data_list: [{ rotation: -90 }] }],
  ])('refuses a segment with another %s', (_name, overrides) => {
    expect(canJoinByStreamCopy([segment(), segment(overrides)])).toBe(false);
  });

  it('refuses segments that carry anything besides one video stream', () => {
    const withAudio = segment();
    withAudio.streams.push({ codec_type: 'audio' } as FFprobeStream);
    expect(canJoinByStreamCopy([withAudio, withAudio])).toBe(false);
  });

  it('refuses to decide from an incomplete probe', () => {
    const unknown = segment({ pix_fmt: undefined });
    expect(canJoinByStreamCopy([unknown, unknown])).toBe(false);
    expect(canJoinByStreamCopy([])).toBe(false);
  });
});
