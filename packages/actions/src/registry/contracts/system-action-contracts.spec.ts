import type { AnnouncementDeliveryStatus } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import { getSystemActionContract } from './system-action-contracts';

describe('system action contracts', () => {
  it('hands every Discord outcome to the step that stores the announcement', () => {
    const statuses: AnnouncementDeliveryStatus[] = [
      'delivered',
      'failed',
      'unknown',
    ];
    const delivery = {
      properties: {
        messageUrl: { type: 'string' },
        reason: { type: 'string' },
        status: { enum: statuses },
      },
    };

    expect(
      getSystemActionContract('admin.announcement.publish-discord')
        ?.outputSchema,
    ).toMatchObject(delivery);
    expect(
      getSystemActionContract('admin.announcement.persist')?.inputSchema,
    ).toMatchObject({ properties: { discord: delivery } });
  });
});
