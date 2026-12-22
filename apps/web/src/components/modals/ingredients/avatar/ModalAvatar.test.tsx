import { queryClientWrapper } from '@app-tests/query-client.harness';
import type { ModalProps } from '@genfeedai/props/modals/modal.props';
import type { BaseButtonProps } from '@genfeedai/props/ui/forms/button.props';
import { render as renderInDom, screen } from '@testing-library/react';
import type { PropsWithChildren, ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import ModalAvatar from '@/components/modals/ingredients/avatar/ModalAvatar';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

/** Each spec gets its own query cache, like a fresh page load. */
function render(ui: ReactElement) {
  return renderInDom(ui, { wrapper: queryClientWrapper() });
}

// Mock dependencies
vi.mock('@ui/modals/modal/Modal', () => ({
  __esModule: true,
  default: ({ children }: ModalProps) => (
    <div data-testid="modal">{children}</div>
  ),
}));

vi.mock('@ui/modals/actions/ModalActions', () => ({
  __esModule: true,
  default: ({ children }: PropsWithChildren) => (
    <div data-testid="modal-actions">{children}</div>
  ),
}));

vi.mock('@ui/primitives/button', () => ({
  __esModule: true,
  Button: ({ label, children, onClick, ...props }: BaseButtonProps) => (
    <button type="button" onClick={onClick} {...props}>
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

vi.mock('@ui/primitives/textarea.form', () => ({
  __esModule: true,
  FormTextarea: () => <textarea data-testid="form-textarea" />,
}));

vi.mock('@genfeedai/hooks/auth/use-authed-service/use-authed-service', () => ({
  __esModule: true,
  default: () => () =>
    Promise.resolve({
      createAvatar: vi.fn(),
      post: vi.fn(),
    }),
  useAuthedService: () => () =>
    Promise.resolve({
      createAvatar: vi.fn(),
      post: vi.fn(),
    }),
}));

vi.mock('@/hooks/utils/use-form-submit/use-form-submit', () => ({
  __esModule: true,
  useFormSubmitWithState: () => ({
    isSubmitting: false,
    onSubmit: vi.fn(),
  }),
}));

vi.mock('react-hook-form', () => ({
  useForm: () => ({
    control: {},
    formState: { errors: {} },
    getValues: vi.fn(),
    handleSubmit: vi.fn((fn) => fn),
    register: vi.fn(),
    reset: vi.fn(),
    setValue: vi.fn(),
    watch: vi.fn(() => ''),
  }),
}));

describe('ModalAvatar', () => {
  const defaultProps = {
    avatarId: 'avatar-1',
    onConfirm: vi.fn(),
    text: 'Test text',
    voiceId: 'voice-1',
  };

  it('renders avatar modal', () => {
    render(<ModalAvatar {...defaultProps} />);
    expect(screen.getByTestId('modal')).toBeInTheDocument();
  });
});
