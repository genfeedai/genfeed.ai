import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { startTwins } from './engine.js';
import { MEDIA_HOST } from './media-twin.js';
import { providerTwins } from './registry.js';

const fixturesDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../fixtures/media',
);

const { values } = parseArgs({
  options: {
    'control-port': { default: '0', type: 'string' },
    'proxy-port': { default: '0', type: 'string' },
  },
});

const engine = await startTwins({
  controlPort: Number(values['control-port']),
  fixturesDirectory,
  proxyPort: Number(values['proxy-port']),
  twins: [...providerTwins],
});

console.log('Provider twins are running. Start the API and workers with:\n');
for (const [name, value] of Object.entries(engine.env)) {
  console.log(`export ${name}=${JSON.stringify(value)}`);
}
console.log(`\nJournal:  curl ${engine.controlUrl}/journal`);
console.log(`Reset:    curl -X POST ${engine.controlUrl}/reset`);
console.log(`Media:    https://${MEDIA_HOST}/<fixture file>`);
console.log(
  'Any host without a twin answers 599 and is listed in the journal. Ctrl+C stops it.',
);

async function stop(): Promise<void> {
  await engine.close();
  process.exit(0);
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
