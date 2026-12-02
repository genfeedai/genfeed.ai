import type { ModalProps } from '@genfeedai/props/modals/modal.props';
import { render, screen } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { describe, expect, it, vi } from 'vitest';
import ModalTrainingNew from '@/components/modals/trainings/ModalTrainingNew';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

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
  Button: ({
    label,
    children,
    onClick,
    ...props
  }: PropsWithChildren<{
    label?: string;
    onClick?: () => void;
  }>) => (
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

vi.mock('@ui/primitives/input', () => ({
  __esModule: true,
  Input: () => <input data-testid="form-input" />,
  default: () => <input data-testid="form-input" />,
}));

vi.mock('@genfeedai/hooks/auth/use-authed-service/use-authed-service', () => ({
  __esModule: true,
  default: () => () =>
    Promise.resolve({
      create: vi.fn(),
      patch: vi.fn(),
      post: vi.fn(),
    }),
  useAuthedService: () => () =>
    Promise.resolve({
      create: vi.fn(),
      patch: vi.fn(),
      post: vi.fn(),
    }),
}));

vi.mock('@genfeedai/hooks/utils/use-socket-manager/use-socket-manager', () => ({
  __esModule: true,
  useSocketManager: () => ({
    isReady: false,
    subscribe: vi.fn(() => vi.fn()),
  }),
}));

vi.mock('@/hooks/utils/use-form-submit/use-form-submit', () => ({
  __esModule: true,
  useFormSubmitWithState: () => ({
    isSubmitting: false,
    onSubmit: vi.fn(),
  }),
}));

vi.mock('react-dropzone', () => ({
  __esModule: true,
  useDropzone: () => ({
    getInputProps: () => ({}),
    getRootProps: () => ({}),
    isDragActive: false,
  }),
}));

vi.mock('react-hook-form', () => ({
  useForm: () => ({
    formState: { errors: {}, isValid: true },
    handleSubmit: vi.fn((fn) => fn),
    register: vi.fn(),
    reset: vi.fn(),
    setValue: vi.fn(),
    watch: vi.fn(() => ''),
  }),
}));

describe('ModalTrainingNew', () => {
  const defaultProps = {
    onSuccess: vi.fn(),
  };

  it('renders training form', () => {
    render(<ModalTrainingNew {...defaultProps} />);
    expect(screen.getByTestId('modal')).toBeInTheDocument();
  });
});
