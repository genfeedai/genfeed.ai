import { describe, expect, it, vi } from 'vitest';

// The catalog of every channel is far larger than the one X rule this route
// needs, and pulling it in adds it to the route's first-load JavaScript.
vi.mock(
  '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract',
  () => {
    throw new Error('the channel capability catalog was imported');
  },
);

describe('AnnouncementsPage imports', () => {
  it('loads without the channel capability catalog', async () => {
    await expect(import('./announcements-page')).resolves.toHaveProperty(
      'default',
    );
  });
});
