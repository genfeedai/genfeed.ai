import { render, screen } from '@testing-library/react';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
import { describe, expect, it } from 'vitest';

const account = {
  handle: '@GenfeedAI',
  name: 'Genfeed.ai',
  platform: 'twitter',
};

describe('ConnectedAccount links', () => {
  it('links the name in the app and opens the handle in a new tab', () => {
    render(
      <ConnectedAccount
        account={account}
        handleHref="https://x.com/GenfeedAI"
        layout="stacked"
        nameHref="/acme/main/settings/profile"
      />,
    );

    const name = screen.getByRole('link', { name: 'Genfeed.ai' });
    expect(name).toHaveAttribute('href', '/acme/main/settings/profile');
    expect(name).not.toHaveAttribute('target');

    const handle = screen.getByRole('link', { name: '@GenfeedAI' });
    expect(handle).toHaveAttribute('href', 'https://x.com/GenfeedAI');
    expect(handle).toHaveAttribute('target', '_blank');
    expect(handle).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('draws plain text when no link is given', () => {
    render(<ConnectedAccount account={account} layout="stacked" />);

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByText('Genfeed.ai')).toBeInTheDocument();
    expect(screen.getByText('@GenfeedAI')).toBeInTheDocument();
  });

  it('links the handle to the profile when the account has no name', () => {
    render(
      <ConnectedAccount
        account={{ handle: '@GenfeedAI', platform: 'twitter' }}
        handleHref="https://x.com/GenfeedAI"
        layout="stacked"
        nameHref="/acme/main/settings/profile"
      />,
    );

    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(screen.getByRole('link', { name: '@GenfeedAI' })).toHaveAttribute(
      'href',
      'https://x.com/GenfeedAI',
    );
  });

  it('leaves the one-line layout unlinked', () => {
    render(
      <ConnectedAccount
        account={account}
        handleHref="https://x.com/GenfeedAI"
        nameHref="/acme/main/settings/profile"
      />,
    );

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
