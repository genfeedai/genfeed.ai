import type {
  DesktopEditingToolKey,
  IDesktopEditingTool,
} from '@genfeedai/contracts/desktop';
import { describe, expect, it } from 'vitest';
import {
  findBlockingEditingTools,
  findRequiredEditingTools,
} from './required-editing-tools';

const skill = (text: string) => ({
  defaultInstructions: undefined,
  description: undefined,
  systemPromptTemplate: text,
});

function tool(
  key: DesktopEditingToolKey,
  status: IDesktopEditingTool['status'],
): IDesktopEditingTool {
  return {
    installCommand: `brew install ${key}`,
    key,
    label: key,
    minimumVersion: null,
    path: status === 'missing' ? null : `/usr/local/bin/${key}`,
    status,
    version: status === 'missing' ? null : '1.0',
  };
}

describe('findRequiredEditingTools', () => {
  it('reads the programs a skill names', () => {
    expect(
      findRequiredEditingTools(
        skill(
          'Cut with ffmpeg, check with ffprobe, then run `bunx remotion` and a headless Chromium.',
        ),
      ),
    ).toEqual(['ffmpeg', 'ffprobe', 'bun', 'browser']);
  });

  it('finds nothing in a skill that runs no program, and ignores look-alike words', () => {
    expect(
      findRequiredEditingTools(skill('Write a caption about a bunch of buns.')),
    ).toEqual([]);
  });

  it('reads the description when there is no template', () => {
    expect(
      findRequiredEditingTools({
        defaultInstructions: undefined,
        description: 'Transcribe with whisper',
        systemPromptTemplate: undefined,
      }),
    ).toEqual(['speech-to-text']);
  });
});

describe('findBlockingEditingTools', () => {
  const readiness = {
    tools: [
      tool('ffmpeg', 'missing'),
      tool('bun', 'too-old'),
      tool('python', 'found'),
    ],
  };

  it('names each needed tool that is missing or too old', () => {
    expect(
      findBlockingEditingTools(['ffmpeg', 'bun', 'python'], readiness).map(
        (blocking) => blocking.key,
      ),
    ).toEqual(['ffmpeg', 'bun']);
  });

  it('lets a skill start when what it needs is there, or when it needs nothing', () => {
    expect(findBlockingEditingTools(['python'], readiness)).toEqual([]);
    expect(findBlockingEditingTools([], readiness)).toEqual([]);
  });
});
