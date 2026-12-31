import {
  CredentialPlatform,
  ReleaseTargetSource,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type {
  IChannelTarget,
  IReleaseGroup,
} from '@genfeedai/contracts/interfaces';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ReleasePreviewPanel from '@/features/posts/release/release-preview-panel';
import '@testing-library/jest-dom/vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@helpers/auth/auth.helper', () => ({
  resolveAuthToken: vi.fn(async () => 'token-123'),
}));
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ getToken: vi.fn() }),
}));
vi.mock('@services/content/posts.service', () => ({
  PostsService: { getInstance: () => ({ findOne: async () => null }) },
}));

function renderPanel(credential?: IChannelTarget['credential']) {
  const target = {
    credential,
    executionState: TargetExecutionState.PUBLISHED,
    id: 'target-1',
    platform: CredentialPlatform.FACEBOOK,
    retryCount: 0,
    source: ReleaseTargetSource.MANUAL,
    timezone: 'UTC',
  } as unknown as IChannelTarget;
  const release = {
    baseContent: 'Hello',
    id: 'release-1',
    targets: [target],
  } as unknown as IReleaseGroup;

  render(<ReleasePreviewPanel release={release} />);
  return screen.getByTestId('release-global-preview');
}

describe('ReleasePreviewPanel account header', () => {
  it('shows only the name of an account that has no handle', () => {
    const preview = renderPanel({
      externalName: 'Acme Page',
      platform: CredentialPlatform.FACEBOOK,
    } as IChannelTarget['credential']);

    const header = preview.querySelector('header');
    expect(header).toHaveTextContent('Acme Page');
    expect(header?.querySelectorAll('p')).toHaveLength(1);
  });

  it('heads an unnamed account with its platform, not a placeholder', () => {
    const header = renderPanel().querySelector('header');

    expect(header).toHaveTextContent('Facebook');
    expect(header).not.toHaveTextContent('Your Account');
    expect(header?.querySelectorAll('p')).toHaveLength(1);
  });
});
