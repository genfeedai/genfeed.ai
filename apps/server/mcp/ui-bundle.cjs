const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const postcss = require('postcss');
const tailwindcss = require('@tailwindcss/postcss');

const repoRoot = path.resolve(__dirname, '../../..');
const entry = path.join(__dirname, 'src/ui/preview-client.tsx');
const style = path.join(__dirname, 'src/ui/preview.css');
const nextImage = path.join(__dirname, 'src/ui/next-image.tsx');
const paths = {
  '@preview-messages/ui': ['apps/web/messages/en/ui.json'],
  '@mcp/*': ['apps/server/mcp/src/*'],
  '@ui/*': ['packages/ui/src/*', 'packages/ui/src/components/*'],
  '@helpers/*': ['packages/helpers/src/*'],
  '@genfeedai/services/*': ['packages/services/*'],
  '@genfeedai/props/*': ['packages/props/*'],
  '@genfeedai/utils/*': ['packages/utils/*'],
};
for (const name of fs.readdirSync(path.join(repoRoot, 'packages'))) {
  const source = `packages/${name}/src`;
  if (!fs.existsSync(path.join(repoRoot, source))) continue;
  paths[`@genfeedai/${name}`] = [`${source}/index.ts`];
  paths[`@genfeedai/${name}/*`] = [`${source}/*`];
}

/** Both Nest/webpack and Vitest consume the identical self-contained browser build. */
async function buildMcpPreview(
  addDependency = () => {},
  addContextDependency = () => {},
) {
  const bundle = await esbuild.build({
    entryPoints: [entry],
    absWorkingDir: repoRoot,
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'GenfeedPreview',
    platform: 'browser',
    conditions: ['browser'],
    // next/image arrives as a module object in this bundle; see next-image.tsx.
    alias: { 'next/image': nextImage },
    target: 'es2022',
    jsx: 'automatic',
    minify: true,
    metafile: true,
    define: {
      'process.env.NODE_ENV': '"production"',
      'process.env': '{}',
      global: 'globalThis',
    },
    tsconfigRaw: { compilerOptions: { baseUrl: repoRoot, paths } },
    logLevel: 'silent',
  });
  const sources = Object.keys(bundle.metafile.inputs)
    .map((input) => path.resolve(repoRoot, input))
    // Every card and shared UI file that went into the bundle, including the
    // helpers that hand class names to it (platform brand colours).
    .filter(
      (file) =>
        file.startsWith(path.join(__dirname, 'src/ui/')) ||
        file.startsWith(path.join(repoRoot, 'packages/ui/src/')) ||
        file.startsWith(path.join(repoRoot, 'packages/helpers/src/ui/')),
    )
    .sort();
  const sourceDirectives = sources
    .map((file) => `@source ${JSON.stringify(file)};`)
    .join('\n');
  const stylesheet = await postcss([
    tailwindcss({ base: repoRoot, optimize: { minify: true } }),
  ]).process(`${fs.readFileSync(style, 'utf8')}\n${sourceDirectives}`, {
    from: style,
  });
  for (const input of Object.keys(bundle.metafile.inputs))
    addDependency(path.resolve(repoRoot, input));
  for (const message of stylesheet.messages) {
    if (message.type === 'dependency') addDependency(message.file);
    if (message.type === 'dir-dependency' && message.dir)
      addContextDependency(message.dir);
  }
  addDependency(style);
  return { script: bundle.outputFiles[0].text, css: stylesheet.css };
}

module.exports = { buildMcpPreview };
