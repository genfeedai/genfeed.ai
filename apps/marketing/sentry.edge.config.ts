import { initSentry } from '@configs/sentry.config.base';
import { stripPrivatePaths } from './src/sentry/strip-private-paths';

initSentry({ beforeSend: stripPrivatePaths });
