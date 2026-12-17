import type { MultiPostSchema } from '@genfeedai/client/schemas';
import {
  CredentialPlatform,
  PostCategory,
  PostVisibility,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type { IPostPlatformConfig } from '@genfeedai/contracts/interfaces';
import type { BaseButtonProps } from '@genfeedai/props/ui/forms/button.props';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import type { UseFormReturn } from 'react-hook-form';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ModalPostSetupTab from '@/components/modals/content/post/ModalPostSetupTab';

const mocks = vi.hoisted(() => ({
  postPrompt: vi.fn(),
}));

vi.mock('@genfeedai/hooks/auth/use-authed-service/use-authed-service', () => ({
  __esModule: true,
  useAuthedService: () => async () => ({
    post: mocks.postPrompt,
  }),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  __esModule: true,
  useBrand: () => ({
    brandId: 'brand-1',
  }),
}));

vi.mock('@/hooks/utils/use-websocket-prompt/use-websocket-prompt', () => ({
  __esModule: true,
  useWebsocketPrompt: () => vi.fn(),
}));

vi.mock('@ui/primitives/button', () => ({
  __esModule: true,
  Button: ({
    ariaLabel,
    children,
    icon,
    label,
    onClick,
    variant,
  }: BaseButtonProps) => (
    <button
      aria-label={ariaLabel}
      data-variant={variant}
      type="button"
      onClick={onClick}
    >
      {icon}
      {label || children}
    </button>
  ),
  buttonVariants: () => '',
}));

vi.mock('@ui/primitives/field', () => ({
  __esModule: true,
  default: ({ children }: PropsWithChildren) => (
    <div data-testid="form-control">{children}</div>
  ),
}));

vi.mock('@ui/primitives/input', () => ({
  __esModule: true,
  Input: () => <input data-testid="form-input" />,
}));

vi.mock('@ui/primitives/input-group', () => ({
  __esModule: true,
  InputGroup: ({ children }: PropsWithChildren) => (
    <div data-testid="input-group" role="group">
      {children}
    </div>
  ),
  InputGroupInput: () => <input data-testid="form-input" />,
}));

vi.mock('@ui/primitives/textarea', () => ({
  __esModule: true,
  Textarea: () => <textarea data-testid="form-textarea" />,
}));

vi.mock('@ui/primitives/date-time-picker', () => ({
  __esModule: true,
  default: () => <div data-testid="form-date-time-picker" />,
}));

const xChannel: IPostPlatformConfig = {
  category: PostCategory.TEXT,
  credentialId: 'cred-x',
  customScheduledDate: '',
  description: '',
  enabled: true,
  handle: 'genfeed',
  isShareToFeedSelected: false,
  label: '',
  overrideSchedule: false,
  platform: CredentialPlatform.TWITTER,
  targetExecutionState: TargetExecutionState.SCHEDULED,
  visibility: PostVisibility.PUBLIC,
};

describe('ModalPostSetupTab', () => {
  beforeEach(() => {
    mocks.postPrompt.mockReset();
    mocks.postPrompt.mockResolvedValue({ id: 'prompt-1' });
  });

  const createForm = (values: {
    globalDescription?: string;
    globalLabel?: string;
  }) =>
    ({
      control: {},
      getValues: (field: 'globalDescription' | 'globalLabel') =>
        values[field] ?? '',
      setValue: () => undefined,
      watch: (field: 'globalDescription' | 'globalLabel') =>
        values[field] ?? '',
    }) as unknown as UseFormReturn<MultiPostSchema>;

  const form = createForm({ globalDescription: 'Hello', globalLabel: '' });

  const baseProps = {
    form,
    getMinDateTime: () => new Date(),
    globalScheduledDate: null,
    ingredient: null,
    isLoading: false,
    platformConfigs: [xChannel],
    setGlobalScheduledDate: () => undefined,
  };

  it('holds the shared title, caption and time', () => {
    render(<ModalPostSetupTab {...baseProps} />);

    expect(screen.getByTestId('form-input')).toBeInTheDocument();
    expect(screen.getByTestId('form-textarea')).toBeInTheDocument();
    expect(screen.getByTestId('form-date-time-picker')).toBeInTheDocument();
  });

  it('counts the shared caption against each channel that is on', () => {
    render(<ModalPostSetupTab {...baseProps} />);

    expect(screen.getByText('Characters per channel')).toBeVisible();
    expect(screen.getByText('5/280')).toBeVisible();
  });

  it('counts nothing while every channel is off', () => {
    render(
      <ModalPostSetupTab
        {...baseProps}
        platformConfigs={[{ ...xChannel, enabled: false }]}
      />,
    );

    expect(
      screen.queryByText('Characters per channel'),
    ).not.toBeInTheDocument();
  });

  it('embeds icon-only primary AI buttons inside the title and caption inputs', () => {
    render(
      <ModalPostSetupTab
        {...baseProps}
        form={createForm({ globalDescription: '', globalLabel: '' })}
        ingredient={{ promptText: 'Anime fight at sunset' } as never}
      />,
    );

    const titleButton = screen.getByRole('button', {
      name: 'Generate title with AI',
    });
    const captionButton = screen.getByRole('button', {
      name: 'Generate caption with AI',
    });

    expect(titleButton).toHaveAttribute('data-variant', 'default');
    expect(captionButton).toHaveAttribute('data-variant', 'default');
    expect(titleButton.textContent?.trim()).toBe('');
    expect(captionButton.textContent?.trim()).toBe('');
    expect(titleButton.closest('[data-testid="input-group"]')).not.toBeNull();
    expect(captionButton.closest('[data-testid="input-group"]')).not.toBeNull();
  });

  it('enhances existing title and caption values with AI instead of ignoring them', async () => {
    render(
      <ModalPostSetupTab
        {...baseProps}
        form={createForm({
          globalDescription: 'My draft caption',
          globalLabel: 'My draft title',
        })}
        ingredient={{ promptText: 'Original asset prompt' } as never}
      />,
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Enhance title with AI' }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Enhance caption with AI' }),
    );

    await waitFor(() => {
      expect(mocks.postPrompt).toHaveBeenCalledTimes(2);
    });

    expect(mocks.postPrompt.mock.calls[0][0]).toMatchObject({
      original: 'My draft title',
    });
    expect(mocks.postPrompt.mock.calls[1][0]).toMatchObject({
      original: 'My draft caption',
    });
  });

  it('falls back to the asset prompt when caption is empty', async () => {
    render(
      <ModalPostSetupTab
        {...baseProps}
        form={createForm({ globalDescription: '', globalLabel: '' })}
        ingredient={{ promptText: 'Original asset prompt' } as never}
      />,
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Generate caption with AI' }),
    );

    await waitFor(() => {
      expect(mocks.postPrompt).toHaveBeenCalledTimes(1);
    });

    expect(mocks.postPrompt.mock.calls[0][0]).toMatchObject({
      original: 'Original asset prompt',
    });
  });
});
