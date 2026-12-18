import { queryClientWrapper } from '@app-tests/query-client.harness';
import { IngredientCategory } from '@genfeedai/contracts';
import type { ChannelVideoStatus } from '@genfeedai/contracts/api-types/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { CredentialsService } from '@services/organization/credentials.service';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ChannelVideoAlerts from './ChannelVideoAlerts';
import ChannelVideoSettingToggle from './ChannelVideoSettingToggle';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

const VIDEO = {
  category: IngredientCategory.VIDEO,
  id: 'video-1',
} as IIngredient;
const INSTAGRAM = { credentialId: 'ig-1', platform: 'instagram' };
const YOUTUBE = { credentialId: 'yt-1', platform: 'youtube' };

const COMPLIANT: ChannelVideoStatus = {
  assetId: 'video-1',
  conversion: null,
  diagnostics: [],
  isAutoConvertEnabled: false,
  isAvailable: true,
  isConvertible: false,
};
const OVER_LIMIT: ChannelVideoStatus = {
  ...COMPLIANT,
  diagnostics: [
    {
      actual: '43.7Mbps',
      assetId: 'video-1',
      code: 'limit_exceeded',
      kind: 'video',
      limit: 'maximum 25Mbps',
      message: 'instagram: Video bitrate 43.7Mbps exceeds the maximum.',
      platform: 'instagram',
      property: 'videoBitrate',
      severity: 'error',
    } as ChannelVideoStatus['diagnostics'][number],
  ],
  isConvertible: true,
};

/** Stands in for the API: what is stored per account, changed only by writes. */
let stored: Record<string, ChannelVideoStatus>;
let service: CredentialsService;

beforeEach(() => {
  stored = { 'ig-1': OVER_LIMIT, 'yt-1': COMPLIANT };
  service = {
    convertVideo: vi.fn(async (id: string) => {
      stored[id] = {
        ...stored[id],
        conversion: { copyId: 'copy-1', state: 'ready' },
      };
      return stored[id];
    }),
    getVideoConversion: vi.fn(async (id: string) => stored[id]),
    getVideoConversionSetting: vi.fn(async (id: string) => stored[id]),
    updateVideoConversionSetting: vi.fn(
      async (id: string, isAutoConvertEnabled: boolean) => {
        stored[id] = { ...stored[id], isAutoConvertEnabled };
        return stored[id];
      },
    ),
  } as unknown as CredentialsService;
  vi.spyOn(CredentialsService, 'getInstance').mockImplementation(() => service);
});

afterEach(() => vi.restoreAllMocks());

const renderWithQuery = (children: ReactNode) =>
  render(children, { wrapper: queryClientWrapper() });

const settled = (count: number) =>
  waitFor(() =>
    expect(service.getVideoConversion).toHaveBeenCalledTimes(count),
  );

describe('ChannelVideoAlerts', () => {
  it('names the channel, the measured value and the limit, and only for the channel that refuses the video', async () => {
    renderWithQuery(
      <ChannelVideoAlerts channels={[INSTAGRAM, YOUTUBE]} media={[VIDEO]} />,
    );

    expect(
      await screen.findByText(
        'Bitrate: Instagram accepts up to 25 Mbps. This video is 43.7 Mbps.',
      ),
    ).toBeInTheDocument();
    await settled(2);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.queryByText(/YouTube/)).not.toBeInTheDocument();
  });

  it('converts for that channel in one action', async () => {
    renderWithQuery(
      <ChannelVideoAlerts channels={[INSTAGRAM, YOUTUBE]} media={[VIDEO]} />,
    );

    await userEvent.click(
      await screen.findByRole('button', { name: 'Convert for Instagram' }),
    );

    expect(
      await screen.findByText('The copy for Instagram is ready'),
    ).toBeInTheDocument();
    expect(stored['yt-1'].conversion).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Convert for Instagram' }),
    ).not.toBeInTheDocument();
  });

  it('shows the same stored value in the alert and in the account settings', async () => {
    renderWithQuery(
      <>
        <ChannelVideoAlerts channels={[INSTAGRAM]} media={[VIDEO]} />
        <ChannelVideoSettingToggle credentialId="ig-1" />
      </>,
    );
    const checkbox = await screen.findByRole('checkbox', {
      name: 'Always convert automatically for Instagram',
    });
    const toggle = await screen.findByRole('switch');
    expect(checkbox).not.toBeChecked();
    expect(toggle).not.toBeChecked();

    await userEvent.click(checkbox);
    await waitFor(() => expect(screen.getByRole('switch')).toBeChecked());
    expect(stored['ig-1'].isAutoConvertEnabled).toBe(true);

    await userEvent.click(screen.getByRole('switch'));
    await waitFor(() =>
      expect(
        screen.getByRole('checkbox', { name: /Always convert/ }),
      ).not.toBeChecked(),
    );
  });

  it('gives the reason a conversion failed and offers another try', async () => {
    stored['ig-1'] = {
      ...OVER_LIMIT,
      conversion: {
        copyId: 'copy-1',
        reason: 'The encoder stopped.',
        state: 'failed',
      },
    };
    renderWithQuery(
      <ChannelVideoAlerts channels={[INSTAGRAM]} media={[VIDEO]} />,
    );

    expect(await screen.findByText('The encoder stopped.')).toBeInTheDocument();
    expect(
      screen.getByText('The post will not be sent with the original.'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Convert again' }),
    ).toBeInTheDocument();
  });

  it('offers no conversion when only a content change would fix the video', async () => {
    stored['ig-1'] = { ...OVER_LIMIT, isConvertible: false };
    renderWithQuery(
      <ChannelVideoAlerts channels={[INSTAGRAM]} media={[VIDEO]} />,
    );

    expect(
      await screen.findByText(/without changing the content/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('says a post uses a converted copy, and stays quiet about a read-only original', async () => {
    stored['ig-1'] = {
      ...OVER_LIMIT,
      conversion: { copyId: 'copy-1', state: 'ready' },
    };
    const view = renderWithQuery(
      <ChannelVideoAlerts
        channels={[INSTAGRAM]}
        isReadOnly
        media={[{ ...VIDEO, id: 'copy-1' } as IIngredient]}
      />,
    );
    expect(
      await screen.findByText('This post uses a converted copy for Instagram'),
    ).toBeInTheDocument();
    view.unmount();

    const { container } = renderWithQuery(
      <ChannelVideoAlerts channels={[INSTAGRAM]} isReadOnly media={[VIDEO]} />,
    );
    await settled(2);
    expect(container).toBeEmptyDOMElement();
  });

  it('does not ask about images', () => {
    renderWithQuery(
      <ChannelVideoAlerts
        channels={[INSTAGRAM]}
        media={[
          { ...VIDEO, category: IngredientCategory.IMAGE } as IIngredient,
        ]}
      />,
    );
    expect(service.getVideoConversion).not.toHaveBeenCalled();
  });
});

describe('ChannelVideoSettingToggle', () => {
  it('is hidden for a channel that cannot convert yet', async () => {
    stored['yt-1'] = { ...COMPLIANT, isAvailable: false };
    const { container } = renderWithQuery(
      <ChannelVideoSettingToggle credentialId="yt-1" />,
    );
    await waitFor(() =>
      expect(service.getVideoConversionSetting).toHaveBeenCalled(),
    );
    expect(container).toBeEmptyDOMElement();
  });
});
