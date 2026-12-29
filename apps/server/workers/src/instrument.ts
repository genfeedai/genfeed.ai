import { getSentryConfig } from '@libs/config/sentry.config';
import { init } from '@sentry/nestjs';
import { workerSentryBeforeSend } from '@workers/monitoring/worker-sentry-before-send';

const config = getSentryConfig({
  serviceName: 'workers',
});

if (config) {
  init({ ...config, beforeSend: workerSentryBeforeSend });
}
