import { ModalEnum } from '@genfeedai/contracts';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import ModalArticle from '@/components/modals/content/article/ModalArticle';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

vi.mock('@ui/modals/modal/Modal', () => ({
  default: function ModalMock({
    children,
    id,
    title,
  }: {
    children: ReactNode;
    id: string;
    title?: string;
  }) {
    return (
      <div data-modal-id={id} data-testid="modal">
        {title ? <h2>{title}</h2> : null}
        {children}
      </div>
    );
  },
}));

vi.mock('@ui/modals/actions/ModalActions', () => ({
  default: function ModalActionsMock({ children }: { children: ReactNode }) {
    return <div>{children}</div>;
  },
}));

vi.mock('@genfeedai/hooks/auth/use-authed-service/use-authed-service', () => ({
  default: () => () =>
    Promise.resolve({
      generateArticles: vi.fn(() => Promise.resolve([{ id: 'article-1' }])),
      post: vi.fn(() => Promise.resolve({ id: 'article-1' })),
    }),
  useAuthedService: () => () =>
    Promise.resolve({
      generateArticles: vi.fn(() => Promise.resolve([{ id: 'article-1' }])),
      post: vi.fn(() => Promise.resolve({ id: 'article-1' })),
    }),
}));

vi.mock('@ui/primitives/input.form', () => ({
  FormInput: (props: { name: string }) => <input name={props.name} />,
}));

vi.mock('@ui/primitives/textarea.form', () => ({
  FormTextarea: (props: { name: string }) => <textarea name={props.name} />,
}));

vi.mock('react-hook-form', () => ({
  useForm: () => ({
    clearErrors: vi.fn(),
    formState: { errors: {} },
    getValues: vi.fn(() => ({
      content: '',
      count: '1',
      label: '',
      prompt: '',
    })),
    handleSubmit: vi.fn((fn) => fn),
    register: vi.fn(),
    reset: vi.fn(),
    setError: vi.fn(),
    setValue: vi.fn(),
    trigger: vi.fn(),
    watch: vi.fn(() => ''),
  }),
}));

describe('ModalArticle', () => {
  const defaultProps = {
    onConfirm: vi.fn(),
  };

  it('renders article form', () => {
    render(<ModalArticle {...defaultProps} />);
    expect(screen.getByTestId('modal')).toBeInTheDocument();
  });

  it('listens on ModalEnum.ARTICLE for the publishing calendar', () => {
    render(<ModalArticle {...defaultProps} />);

    expect(screen.getByTestId('modal')).toHaveAttribute(
      'data-modal-id',
      ModalEnum.ARTICLE,
    );
    expect(screen.getByText('Create New Article')).toBeInTheDocument();
  });

  it('names the enhance switch with its own label', () => {
    render(<ModalArticle {...defaultProps} />);

    expect(screen.getByRole('switch', { name: 'Enhance' })).toBeInTheDocument();
  });
});
