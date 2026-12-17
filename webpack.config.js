const path = require('path');
const fs = require('fs');

const webpack = require('webpack');
const dotenv = require('dotenv');
const glob = require('glob');
const CopyWebpackPlugin = require('copy-webpack-plugin');
const {BannerPlugin, DefinePlugin, EnvironmentPlugin} = require('webpack');
const TerserPlugin = require('terser-webpack-plugin');

const CircularDependencyPlugin = require('circular-dependency-plugin');
const {version} = require('./packages/webex/package.json');
const callingPackage = require('./packages/calling/package.json');

const webexPackagesDirectory = path.resolve(__dirname, 'packages/@webex');
const pluginAssetDirectories = fs
  .readdirSync(webexPackagesDirectory, {withFileTypes: true})
  .filter((entry) => entry.isDirectory())
  .map((entry) => ({
    name: entry.name,
    directory: path.join(webexPackagesDirectory, entry.name, 'assets'),
  }))
  .filter(({directory}) => fs.existsSync(directory));

dotenv.config();
dotenv.config({path: '.env.default'});

/**
 * @returns {boolean | {cert: Buffer, key: Buffer}} Optional local HTTPS credentials.
 */
function sampleHttpsOptions() {
  const cert = process.env.WEBEX_SAMPLE_TLS_CERT;
  const key = process.env.WEBEX_SAMPLE_TLS_KEY;

  if (cert === undefined && key === undefined) return true;
  if (!cert || !key) {
    throw new Error('Set both WEBEX_SAMPLE_TLS_CERT and WEBEX_SAMPLE_TLS_KEY.');
  }

  return {
    cert: fs.readFileSync(path.resolve(cert)),
    key: fs.readFileSync(path.resolve(key)),
  };
}

/**
 * @param {object} env Webpack CLI environment.
 * @returns {boolean} Whether this is the opt-in whiteboard test server.
 */
function isLocalWhiteboardTest(env) {
  return Boolean(
    env?.WEBPACK_SERVE &&
      env.NODE_ENV === 'development' &&
      process.env.WEBEX_LOCAL_WHITEBOARD_TEST === '1'
  );
}

/**
 * Webpack Config
 *
 * @param {object} [env]
 * @param {string} env.NODE_ENV
 * @returns {object}
 */
module.exports = (env = {NODE_ENV: process.env.NODE_ENV || 'production'}) => ({
  entry: {
    webex: {
      import:
        env && env.NODE_ENV === 'development'
          ? `${path.resolve(__dirname)}/packages/webex/src/index.js`
          : './packages/webex',
      library: {
        name: 'Webex',
        type: 'umd',
      },
    },
    ...(env && env.umd
      ? {
          'webex-first-party': {
            import: `${path.resolve(__dirname)}/packages/webex/src/webex-first-party.js`,
            library: {
              name: 'Webex',
              type: 'umd',
            },
          },
        }
      : {}),
    meetings: {
      import: `${path.resolve(__dirname)}/packages/webex/src/meetings.js`,
      library: {
        name: 'Webex',
        type: 'umd',
      },
    },
    encryption: {
      import: `${path.resolve(__dirname)}/packages/@webex/plugin-encryption/src/webex.js`,
      library: {
        name: 'Webex',
        type: 'umd',
      },
    },
    calling: {
      import: `${path.resolve(__dirname)}/packages/webex/src/calling.js`,
      library: {
        name: 'Calling',
        type: 'umd',
        export: 'default',
      },
    },
    'contact-center': {
      import: `${path.resolve(__dirname)}/packages/@webex/contact-center/src/webex.js`,
      library: {
        name: 'Webex',
        type: 'umd',
        export: 'default',
      },
    },
  },
  mode: env && env.NODE_ENV === 'development' ? 'development' : 'production',
  output: {
    path: path.resolve(__dirname),
    filename: (pathData) => {
      if (pathData.chunk.name === 'contact-center' && env && env.umd) {
        return 'packages/@webex/contact-center/umd/[name].min.js';
      }

      if (env && env.WEBPACK_SERVE) {
        // Serve the compiled SDK at the same URL the sample uses for its static bundle.
        return 'samples/[name].min.js';
      }

      return env && env.umd ? 'packages/webex/umd/[name].min.js' : 'docs/samples/[name].min.js';
    },
  },
  devtool: env && env.NODE_ENV === 'development' ? 'eval-cheap-module-source-map' : 'source-map',
  devServer: {
    https: env?.WEBPACK_SERVE ? sampleHttpsOptions() : true,
    ...(isLocalWhiteboardTest(env) ? {host: 'localhost'} : {}),
    port: process.env.PORT || 8000,
    static: [
      './docs',
      ...pluginAssetDirectories.map(({name, directory}) => ({
        // Keep each plugin's assets in its own URL namespace to avoid filename collisions.
        directory,
        publicPath: `/assets/${name}`,
      })),
    ],
  },
  resolve: {
    fallback: {
      fs: false,
      os: require.resolve('os-browserify'),
      stream: require.resolve('stream-browserify'),
      querystring: require.resolve('querystring-es3'),
      crypto: false,
    },
    extensions: ['.ts', '.js', '.json'],
    alias: glob
      .sync('**/package.json', {cwd: './packages'})
      .map((p) => path.dirname(p))
      .reduce((alias, packageName) => {
        // Always use src as the entry point for local files so that we have the
        // best opportunity for treeshaking; also makes developing easier since
        // we don't need to manually rebuild after changing code.
        alias[`./packages/${packageName}`] = path.resolve(
          __dirname,
          `./packages/${packageName}/src/index`
        );
        alias[`${packageName}`] = path.resolve(__dirname, `./packages/${packageName}/src/index`);

        return alias;
      }, {}),
  },
  module: {
    rules: [
      {
        test: /\.(js|tsx|ts)$/,
        include: [/packages/, path.resolve(__dirname, 'node_modules/xxh3-ts')],
        use: {
          loader: 'babel-loader',
        },
      },
    ],
  },
  ...(env !== 'development' && {
    optimization: {
      minimize: true,
      minimizer: [
        new TerserPlugin({
          cache: true,
          extractComments: false,
          exclude: /(^|\/)assets\//,
          parallel: true,
          sourceMap: true,
          terserOptions: {
            output: {
              preamble: `/*! Webex JS SDK v${process.env.VERSION || version} */`,
              comments: false,
            },
          },
        }),
      ],
    },
  }),
  plugins: [
    new DefinePlugin({
      __WEBEX_LOCAL_WHITEBOARD_TEST__: JSON.stringify(isLocalWhiteboardTest(env)),
    }),
    ...(env && env.umd
      ? [
          new CopyWebpackPlugin({
            patterns: [
              ...pluginAssetDirectories.map(({name, directory}) => ({
                from: directory,
                to: `packages/webex/umd/assets/${name}`,
                globOptions: {
                  ignore: ['**/README.md', '**/*.map', '**/.*'],
                },
              })),
            ],
          }),
        ]
      : []),
    // If in integration and building for production (not testing) use production URLS
    ...(env && env.NODE_ENV === 'test'
      ? [
          new webpack.ProvidePlugin({
            process: 'process/browser',
          }),
          // Environment Plugin doesn't override already defined Environment Variables (i.e. DotENV)
          new EnvironmentPlugin({
            WEBEX_LOG_LEVEL: 'log',
            DEBUG: '',
            NODE_ENV: 'production',
            // The following environment variables are specific to our continuous
            // integration process and should not be used in general
            ATLAS_SERVICE_URL: 'https://atlas-intb.ciscospark.com/admin/api/v1',
            CONVERSATION_SERVICE: 'https://conversation-intb.ciscospark.com/conversation/api/v1',
            ENCRYPTION_SERVICE_URL: 'https://encryption-intb.ciscospark.com/encryption/api/v1',
            HYDRA_SERVICE_URL: 'https://hydra-intb.ciscospark.com/v1/',
            IDBROKER_BASE_URL: 'https://idbrokerbts.webex.com',
            IDENTITY_BASE_URL: 'https://identitybts.webex.com',
            U2C_SERVICE_URL: 'https://u2c-intb.ciscospark.com/u2c/api/v1',
            SQDISCOVERY_SERVICE_URL: 'https://ds.ciscospark.com/v1/region',
            WDM_SERVICE_URL: 'https://wdm-intb.ciscospark.com/wdm/api/v1',
            WHISTLER_API_SERVICE_URL: 'https://whistler.allnint.ciscospark.com/api/v1',
            WEBEX_CONVERSATION_DEFAULT_CLUSTER: 'urn:TEAM:us-east-1_int13:identityLookup',
          }),
        ]
      : [
          new webpack.ProvidePlugin({
            process: 'process/browser',
          }),
          new BannerPlugin({
            banner: `Webex JS SDK v${process.env.VERSION || version}`,
          }),
          new EnvironmentPlugin({
            WEBEX_LOG_LEVEL: 'log',
            DEBUG: '',
            NODE_ENV: env && env.NODE_ENV === 'development' ? 'development' : 'production',
          }),
          // This allows overwriting of process.env
          new DefinePlugin({
            'process.env': {
              // Use production URLs with samples
              ATLAS_SERVICE_URL: JSON.stringify('https://atlas-a.wbx2.com/admin/api/v1'),
              CONVERSATION_SERVICE: JSON.stringify('https://conv-a.wbx2.com/conversation/api/v1'),
              ENCRYPTION_SERVICE_URL: JSON.stringify('https://encryption-a.wbx2.com'),
              HYDRA_SERVICE_URL: JSON.stringify('https://api.ciscospark.com/v1'),
              IDBROKER_BASE_URL: JSON.stringify('https://idbroker.webex.com'),
              IDENTITY_BASE_URL: JSON.stringify('https://identity.webex.com'),
              U2C_SERVICE_URL: JSON.stringify('https://u2c.svc.webex.com/u2c/api/v1'),
              SQDISCOVERY_SERVICE_URL: JSON.stringify('https://ds.ciscospark.com/v1/region'),
              WDM_SERVICE_URL: JSON.stringify('https://wdm-a.wbx2.com/wdm/api/v1'),
              WHISTLER_API_SERVICE_URL: JSON.stringify(
                'https://whistler-prod.allnint.ciscospark.com/api/v1'
              ),
              CALLING_SDK_VERSION: JSON.stringify(callingPackage.version),
            },
          }),
        ]),
    new CircularDependencyPlugin({
      // exclude detection of files based on a RegExp
      exclude: /a\.js|node_modules/,
      // add errors to webpack instead of warnings
      failOnError: true,
      // allow import cycles that include an asyncronous import,
      // e.g. via import(/* webpackMode: "weak" */ './file.js')
      allowAsyncCycles: false,
      // set the current working directory for displaying module paths
      cwd: process.cwd(),
    }),
  ],
});
