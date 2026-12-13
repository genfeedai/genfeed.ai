import { runPageModuleTests } from '@shared/pages/pageTestUtils';
import * as PageModule from './page';

runPageModuleTests(
  'apps/marketing/app/(landing)/christmas/photos/page',
  PageModule,
);
