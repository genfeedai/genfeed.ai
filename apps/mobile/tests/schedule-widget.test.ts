import { expect, it, vi } from 'vitest';
import { syncWidget } from '@/services/schedule-widget.ios';

const widget = vi.hoisted(() => ({
  updateTimeline: vi.fn(),
  updateSnapshot: vi.fn(),
}));
vi.mock('expo-widgets', () => ({ createWidget: () => widget }));
vi.mock('@expo/ui/swift-ui', () => ({ Text: 'span', VStack: 'div' }));

it('replaces the shared iOS timeline with a neutral snapshot at sign-out', () => {
  syncWidget([]);
  expect(widget.updateTimeline.mock.calls[0][0][0].props.lines).toBe(
    'No upcoming posts',
  );
  syncWidget();
  expect(widget.updateSnapshot).toHaveBeenCalledWith({
    lines: 'Open Genfeed to load your schedule',
  });
});
