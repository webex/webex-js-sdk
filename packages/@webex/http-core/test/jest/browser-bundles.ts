/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Builds the two browser bundles the Jest `browser` project exercises (W04, ADR-0003):
 *
 * - `umd-pipeline`: the shipped UMD build path. It reuses the root webpack.config.js, which aliases
 *   every workspace package to its `src/index` and compiles it with babel-loader.
 * - `npm-consumer`: what an application bundler produces from the published package. It resolves
 *   `@webex/http-core` through `main` (`dist/index.js`) and the package `browser` field, with the same
 *   Node polyfills and `process` shim as the root config.
 *
 * Each bundle's module list is saved so bundle-resolution.ts can prove which transport it contains.
 */

import fs from 'fs';
import path from 'path';

import webpack, {Configuration, StatsCompilation, StatsModule} from 'webpack';

export const PACKAGE_ROOT = path.resolve(__dirname, '../..');
export const WORKSPACE_ROOT = path.resolve(PACKAGE_ROOT, '../../..');
const ENTRY = path.join(PACKAGE_ROOT, 'test/integration/browser/fixtures/entry.ts');
const MEMBRANE_HOST_ENTRY = path.join(
  PACKAGE_ROOT,
  'test/integration/browser/fixtures/membrane-host.ts'
);

/**
 * The two fixture entries are TypeScript test scaffolding. The root config's babel-loader rule
 * already compiles them for `umd-pipeline`; the other bundles get this rule, which only removes their
 * types, so no http-core module passes through a loader the published package would not see.
 */
/** One entry of `bundles.json`, which the browser suites read through HTTP_CORE_HARNESS_BUNDLES. */
export interface BrowserBundle {
  file: string;
  bytes: number;
  modules: string[];
}

const STRIP_ENTRY_TYPES = {
  test: /\.ts$/,
  include: [ENTRY, MEMBRANE_HOST_ENTRY],
  use: {
    loader: 'babel-loader',
    options: {babelrc: false, configFile: false, presets: ['@babel/preset-typescript']},
  },
};

/**
 * The root config resolves its aliases with a glob relative to the working directory, so it must be
 * evaluated from the workspace root exactly as the shipped build does.
 * @returns {Object}
 */
function loadRootConfig(): Configuration {
  const previous = process.cwd();

  process.chdir(WORKSPACE_ROOT);
  try {
    // eslint-disable-next-line global-require, import/no-dynamic-require
    return require(path.join(WORKSPACE_ROOT, 'webpack.config.js'))({NODE_ENV: 'production'});
  } finally {
    process.chdir(previous);
  }
}

/**
 * @param {Object} config
 * @returns {Promise<Object>} webpack stats JSON
 */
function compile(config: Configuration): Promise<StatsCompilation> {
  return new Promise((resolve, reject) => {
    webpack(config, (error, stats) => {
      if (error) {
        reject(error);

        return;
      }
      if (stats!.hasErrors()) {
        reject(new Error(stats!.toString({all: false, errors: true, errorDetails: true})));

        return;
      }
      resolve(stats!.toJson({all: false, modules: true, assets: true, nestedModules: true}));
    });
  });
}

/**
 * @param {Object} stats
 * @returns {Array<string>} absolute or loader-free resource paths of every bundled module
 */
function moduleResources(stats: StatsCompilation): string[] {
  const names: string[] = [];
  const visit = (modules: StatsModule[] = []) => {
    modules.forEach((module) => {
      if (module.nameForCondition) {
        names.push(module.nameForCondition);
      }
      visit(module.modules);
    });
  };

  visit(stats.modules);

  return [...new Set(names)].sort();
}

/**
 * @param {string} outputDirectory
 * @returns {Promise<Object>} bundle name → {file, bytes, modules}
 */
export async function buildBrowserBundles(
  outputDirectory: string
): Promise<Record<string, BrowserBundle>> {
  const root = loadRootConfig();

  const umdPipeline: Configuration & {devServer: undefined} = {
    ...root,
    entry: {'umd-pipeline': {import: ENTRY}},
    output: {path: outputDirectory, filename: '[name].js'},
    devtool: false,
    devServer: undefined,
  };

  const npmConsumer: Configuration = {
    mode: 'production',
    target: 'web',
    context: PACKAGE_ROOT,
    entry: {'npm-consumer': ENTRY},
    output: {path: outputDirectory, filename: '[name].js'},
    devtool: false,
    resolve: {fallback: root.resolve!.fallback},
    module: {rules: [STRIP_ENTRY_TYPES]},
    plugins: [new webpack.ProvidePlugin({process: 'process/browser.js'})],
  };

  const bundles: Record<string, BrowserBundle> = {};

  for (const config of [umdPipeline, npmConsumer]) {
    const [name] = Object.keys(config.entry as Record<string, unknown>);
    // eslint-disable-next-line no-await-in-loop
    const stats = await compile(config);
    const file = path.join(outputDirectory, `${name}.js`);

    bundles[name] = {file, bytes: fs.statSync(file).size, modules: moduleResources(stats)};
  }

  // The membrane host (W07) is test scaffolding, not an http-core bundle, so it stays out of the
  // bundle map that bundle-resolution.ts asserts over.
  await compile({
    mode: 'production',
    target: 'web',
    context: PACKAGE_ROOT,
    entry: {'membrane-host': MEMBRANE_HOST_ENTRY},
    output: {path: outputDirectory, filename: '[name].js'},
    devtool: false,
    module: {rules: [STRIP_ENTRY_TYPES]},
  });

  fs.writeFileSync(path.join(outputDirectory, 'bundles.json'), JSON.stringify(bundles, null, 2));

  return bundles;
}
