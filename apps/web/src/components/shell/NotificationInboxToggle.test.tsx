import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/shell/use-notification-inbox', () => ({
  useNotificationInbox: () => ({ count: { data: { unreadCount: 2 } } }),
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

import NotificationInboxToggle from './NotificationInboxToggle';

describe('NotificationInboxToggle', () => {
  it('opens the notifications view once the panel is ready', async () => {
    const onToggle = vi.fn();
    render(<NotificationInboxToggle isPressed={false} onToggle={onToggle} />);

    await userEvent.click(screen.getByTestId('topbar-notifications-toggle'));

    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('holds its place but does nothing while the panel loads', async () => {
    const onToggle = vi.fn();
    render(
      <NotificationInboxToggle
        isDisabled
        isPressed={false}
        onToggle={onToggle}
      />,
    );

    const bell = screen.getByTestId('topbar-notifications-toggle');
    expect(bell).toBeDisabled();
    expect(bell).not.toHaveAttribute('aria-controls');
    await userEvent.setup({ pointerEventsCheck: 0 }).click(bell);
    expect(onToggle).not.toHaveBeenCalled();
  });
});
