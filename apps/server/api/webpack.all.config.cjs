const path = require('node:path');
const createWebpackConfig = require('../../../webpack.base.config');

const config = createWebpackConfig({
  appDir: __dirname,
  appName: 'api-all',
  distPath: 'apps',
  distRoot: path.resolve(__dirname, '..'),
  entries: {
    'api/main': 'src/main.ts',
    'api-articles-seed/main': 'src/seeds/articles-seed.entrypoint.ts',
    'api-credential-backfill/main': 'scripts/backfill-credential-encryption.ts',
    'api-harness-profile-seed/main':
      'src/seeds/harness-profile-seed.entrypoint.ts',
    'api-instagram-recheck/main':
      'scripts/recheck-stopped-instagram-posts.entrypoint.ts',
    'api-legacy-replies/main':
      'scripts/legacy-replies/legacy-replies.entrypoint.ts',
    'api-reference-data-sync/main':
      'src/seeds/reference-data-sync.entrypoint.ts',
  },
  nodeModulesDir: path.resolve(__dirname, '../../../node_modules'),
});

config.resolve.alias['@api-types'] = path.resolve(
  __dirname,
  '../../../packages/contracts/src/api-types',
);

module.exports = config;
