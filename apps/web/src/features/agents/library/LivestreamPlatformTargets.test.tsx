import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import LivestreamPlatformTargets from './LivestreamPlatformTargets';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

describe('LivestreamPlatformTargets', () => {
  it('says YouTube gets a message only when the member sends it', () => {
    render(
      <LivestreamPlatformTargets
        form={{
          contextTemplate: '',
          description: '',
          hostPromptTemplate: '',
          label: '',
          linkLabel: '',
          linkUrl: '',
          maxAutoPostsPerHour: 6,
          minimumMessageGapSeconds: 90,
          scheduledCadenceMinutes: 10,
          transcriptEnabled: false,
          twitchChannelId: '',
          twitchCredentialId: '',
          twitchSenderId: '',
          youtubeChannelId: '',
          youtubeCredentialId: '',
          youtubeLiveChatId: '',
        }}
        onFormChange={vi.fn()}
        twitchLastPostedAt={undefined}
        youtubeLastPostedAt={undefined}
      />,
    );

    expect(
      screen.getByText(
        'Messages go to YouTube only when you press Send Now. Scheduled messages post to Twitch only.',
      ),
    ).toBeInTheDocument();
  });
});
