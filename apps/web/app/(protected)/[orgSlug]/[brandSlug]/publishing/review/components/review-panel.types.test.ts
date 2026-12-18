import type { ITurboRunItem } from '@genfeedai/contracts/interfaces';

import type { ReviewPanelItem } from './review-panel.types';

describe('ReviewPanelItem', () => {
  it('extends the batch item contract with optional review metadata', () => {
    expectTypeOf<ReviewPanelItem>().toMatchTypeOf<ITurboRunItem>();
    expectTypeOf<
      Pick<
        ReviewPanelItem,
        | 'gateOverallScore'
        | 'gateReasons'
        | 'opportunitySourceType'
        | 'opportunitySourceUrl'
        | 'opportunityTopic'
      >
    >().toEqualTypeOf<{
      gateOverallScore?: number;
      gateReasons?: string[];
      opportunitySourceType?: 'trend' | 'event' | 'evergreen';
      opportunitySourceUrl?: string;
      opportunityTopic?: string;
    }>();
  });
});
