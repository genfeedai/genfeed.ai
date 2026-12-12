import '@testing-library/jest-dom/vitest';
import { render, screen, within } from '@testing-library/react';
import ModalFormErrors from '@ui/modals/form-errors/ModalFormErrors';
import { describe, expect, it } from 'vitest';

describe('ModalFormErrors', () => {
  it('renders nothing while the form has no errors', () => {
    const { container } = render(<ModalFormErrors errors={{}} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('lists every field error, nested ones by path, in one alert', () => {
    render(
      <ModalFormErrors
        errors={{
          label: { message: 'Required', type: 'required' },
          platform: { handle: { message: 'Too long', type: 'max' } },
        }}
      />,
    );

    const alert = screen.getByRole('alert');
    const items = within(alert).getAllByRole('listitem');

    expect(items.map((item) => item.textContent)).toEqual([
      'label: Required',
      'platform.handle: Too long',
    ]);
  });
});
