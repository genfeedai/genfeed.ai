import type { AgentToolCall } from '@genfeedai/agent/models/agent-chat.model';
import { describe, expect, it } from 'vitest';
import {
  buildLocalRunCard,
  findLocalRunOutputPath,
} from './local-run-card.util';

const bash = (
  id: string,
  input: Record<string, string>,
  status: AgentToolCall['status'] = 'completed',
): AgentToolCall => ({
  arguments: { summary: JSON.stringify(input) },
  id,
  name: 'Bash',
  status,
});

describe('buildLocalRunCard', () => {
  it('turns each shell command into a step with its description and program', () => {
    const card = buildLocalRunCard({
      messageId: 'm1',
      text: 'Done. The Reel is at /Users/me/Genfeed/Koro/reel/final.mp4.',
      title: 'On this computer',
      toolCalls: [
        bash('t1', {
          command: 'cd reel && ffmpeg -i in.mp4 -vf subtitles=a.srt out.mp4',
          description: 'Burn captions in the brand font',
        }),
        bash('t2', { command: 'ffprobe -v error out.mp4' }, 'running'),
        bash(
          't3',
          { command: 'yt-dlp https://x', description: 'Fetch' },
          'failed',
        ),
      ],
    });

    expect(card?.steps).toEqual([
      {
        id: 't1',
        label: 'Burn captions in the brand font',
        status: 'completed',
        tool: 'ffmpeg',
      },
      {
        id: 't2',
        label: 'ffprobe -v error out.mp4',
        status: 'running',
        tool: 'ffprobe',
      },
      { id: 't3', label: 'Fetch', status: 'failed', tool: 'yt-dlp' },
    ]);
    expect(card?.outputPath).toBe('/Users/me/Genfeed/Koro/reel/final.mp4');
    expect(card?.type).toBe('local_run_card');
  });

  it('reads a summary that was cut off mid-command', () => {
    const card = buildLocalRunCard({
      messageId: 'm1',
      text: '',
      title: 't',
      toolCalls: [
        {
          arguments: {
            summary:
              '{"command":"ffmpeg -i input.mp4 -c copy out.mp4","description":"Cut the intro","extra":"aaaaaaaa',
          },
          id: 't1',
          name: 'Bash',
          status: 'completed',
        },
      ],
    });

    expect(card?.steps[0]).toMatchObject({
      label: 'Cut the intro',
      tool: 'ffmpeg',
    });
  });

  it('returns null for an ordinary turn, with or without tool calls', () => {
    expect(
      buildLocalRunCard({
        messageId: 'm1',
        text: 'Hi',
        title: 't',
        toolCalls: undefined,
      }),
    ).toBeNull();
    expect(
      buildLocalRunCard({
        messageId: 'm1',
        text: 'Hi',
        title: 't',
        toolCalls: [
          {
            arguments: {},
            id: 'g1',
            name: 'get_context',
            status: 'completed',
          },
        ],
      }),
    ).toBeNull();
  });
});

describe('findLocalRunOutputPath', () => {
  it('takes the last media path and ignores other files', () => {
    expect(
      findLocalRunOutputPath(
        'Wrote /Users/me/a/draft.mp4 then /Users/me/a/notes.txt and `/Users/me/a/final.mov`.',
      ),
    ).toBe('/Users/me/a/final.mov');
    expect(findLocalRunOutputPath('No file yet.')).toBeUndefined();
  });
});
