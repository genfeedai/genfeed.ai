import { AnnouncementSerializer } from '@serializers/server/admin/announcement.serializer';
import { describe, expect, it } from 'vitest';

describe('AnnouncementSerializer', () => {
  it('sends everything the history row shows, including the Discord status', () => {
    const row = {
      body: 'Launch day',
      channels: ['discord'],
      discordMessageUrl: 'https://discord.test/1',
      discordStatus: 'delivered',
    };

    const output = AnnouncementSerializer.serialize({
      ...row,
      id: 'announcement-1',
    }) as { data: { attributes: Record<string, unknown> } };

    expect(output.data.attributes).toMatchObject(row);
  });
});
