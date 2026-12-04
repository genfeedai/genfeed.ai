const path = require('node:path');
const createWebpackConfig = require('../../../webpack.base.config');

module.exports = createWebpackConfig({
  appDir: __dirname,
  appName: 'workers-all',
  distPath: 'apps',
  distRoot: path.resolve(__dirname, '..'),
  entries: {
    'workers/main': 'src/main.ts',
    'workers-default-queue-drain/main':
      'src/maintenance/default-queue-drain.entrypoint.ts',
    'workers-fal-model-sync/main':
      'src/maintenance/fal-model-sync.entrypoint.ts',
  },
  nodeModulesDir: path.resolve(__dirname, '../../../node_modules'),
});
