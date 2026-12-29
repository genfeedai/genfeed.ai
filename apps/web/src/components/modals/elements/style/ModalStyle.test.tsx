import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ModalStyle from '@/components/modals/elements/style/ModalStyle';

const [firstModel, secondModel] = Object.values(MODEL_KEYS) as string[];
const { mockSetValue } = vi.hoisted(() => ({ mockSetValue: vi.fn() }));

// Mock dependencies
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@ui/tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@ui/modals/modal/Modal', () => ({
  default: ({
    children,
  }: import('react').ComponentProps<
    typeof import('@ui/modals/modal/Modal').default
  >) => <div data-testid="modal">{children}</div>,
}));

vi.mock('@/hooks/ui/use-crud-modal/use-crud-modal', () => ({
  useCrudModal: () => ({
    closeModal: vi.fn(),
    form: {
      control: {},
      formState: { errors: {}, isValid: false },
      getValues: vi.fn(),
      handleSubmit: vi.fn((fn: (...args: never[]) => unknown) => fn),
      register: vi.fn(),
      reset: vi.fn(),
      setValue: mockSetValue,
      trigger: vi.fn(),
      watch: vi.fn((name: string) => (name === 'models' ? [firstModel] : '')),
    },
    formRef: { current: null },
    handleDelete: vi.fn(),
    isSubmitting: false,
    onSubmit: vi.fn(),
  }),
}));

vi.mock('@ui/modals/actions/ModalActions', () => ({
  default: ({
    children,
  }: import('react').ComponentProps<
    typeof import('@ui/modals/actions/ModalActions').default
  >) => <div>{children}</div>,
}));

vi.mock('@ui/primitives/input.form', () => ({
  FormInput: (props: { name?: string }) => (
    <input data-testid={`input-${props.name ?? 'unknown'}`} />
  ),
}));

vi.mock('@ui/primitives/checkbox', () => ({
  Checkbox: (props: { name?: string }) => (
    <input
      type="checkbox"
      data-testid={`checkbox-${props.name ?? 'unknown'}`}
    />
  ),
}));

vi.mock('@ui/primitives/field', () => ({
  default: ({
    children,
  }: import('react').ComponentProps<
    typeof import('@ui/primitives/field').default
  >) => <div>{children}</div>,
}));

vi.mock('@ui/primitives/button', () => ({
  Button: ({ label, onClick }: { label?: string; onClick?: () => void }) => (
    <button onClick={onClick}>{label}</button>
  ),
  buttonVariants: () => '',
}));

describe('ModalStyle', () => {
  const defaultProps = {
    item: null,
    onConfirm: vi.fn(),
  };

  it('renders style form', () => {
    render(<ModalStyle {...defaultProps} />);
    expect(screen.getByTestId('modal')).toBeInTheDocument();
  });

  it('offers the models as a multiple-choice tile group', () => {
    render(<ModalStyle {...defaultProps} />);

    expect(
      screen.getByRole('group', { name: 'ui.modalStyle.models' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: firstModel })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    fireEvent.click(screen.getByRole('button', { name: secondModel }));

    expect(mockSetValue).toHaveBeenCalledWith(
      'models',
      [firstModel, secondModel],
      { shouldValidate: true },
    );
  });
});
