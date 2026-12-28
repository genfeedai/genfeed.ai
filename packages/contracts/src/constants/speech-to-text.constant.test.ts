import { describe, expect, it } from 'vitest';
import {
  isSpeechToTextTooLong,
  SPEECH_TO_TEXT_PRICE_LABEL,
  speechToTextCredits,
} from './speech-to-text.constant';

describe('speech-to-text price', () => {
  it.each([
    [0.04, 1],
    [1, 1],
    [30, 1],
    [30.096, 1],
    [30.1, 2],
    [31, 2],
    [60, 2],
    [1800, 60],
  ])('charges %s seconds as %s credits', (seconds, credits) => {
    expect(speechToTextCredits(seconds)).toBe(credits);
  });

  it('takes exactly 30 minutes and refuses anything longer', () => {
    expect(isSpeechToTextTooLong(1800)).toBe(false);
    expect(isSpeechToTextTooLong(1800.09)).toBe(false);
    expect(isSpeechToTextTooLong(1800.1)).toBe(true);
  });

  it('says the price in words', () => {
    expect(SPEECH_TO_TEXT_PRICE_LABEL).toBe(
      '1 credit per 30 seconds, up to 30 minutes',
    );
  });
});
