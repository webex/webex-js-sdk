export const CATALOG_INIT_TIMEOUT = 'CATALOG_INIT_TIMEOUT';

/**
 * Extract only the stage and HTTP status that a startup consumer needs.
 * @param {string} stage - Stage at which initialization failed.
 * @param {Error} error - Error from the catalog request or startup timeout.
 * @returns {object}
 */
function getFailure(stage, error) {
  if (error?.code === CATALOG_INIT_TIMEOUT) {
    return {stage: 'startup', code: 'timeout'};
  }

  const {statusCode} = error || {};

  return Number.isInteger(statusCode) ? {stage, statusCode} : {stage};
}

/**
 * Settle the gated startup attempt and expose its failure before SDK ready.
 * @param {Services} services - Services plugin running this attempt.
 * @param {Function} collectCatalog - Starts collection and can report a specific failing stage.
 * @param {string} stage - Default failure stage for collection.
 * @param {string} failureMessage - Log prefix for rejected collection.
 * @returns {Promise<void>}
 */
export async function finishCatalogInit(services, collectCatalog, stage, failureMessage) {
  const {credentials} = services.webex;
  const {supertoken} = credentials;
  const accessToken = supertoken?.access_token;
  let failure;

  const recordFailure = (failedStage, error) => {
    failure = getFailure(failedStage, error);
  };

  // Capture the result of the race once. A fetch that finishes after the timeout
  // can still update the catalog, but its error cannot change the startup result.
  /* eslint-disable no-underscore-dangle */
  const result = await Promise.race([
    collectCatalog(recordFailure).then(() => failure),
    services._makeInitTimeout(),
  ]).catch((error) => {
    services.initFailed = true;
    services.logger.error(`${failureMessage}, ${error?.message}`);

    if (error?.code === CATALOG_INIT_TIMEOUT) return getFailure(stage, error);

    return failure ?? getFailure(stage, error);
  });

  await services._finalizeReady(() => {
    if (
      services.webex.credentials === credentials &&
      credentials.supertoken === supertoken &&
      supertoken?.access_token === accessToken
    ) {
      services.catalogInitError = result;
    }
  });
  /* eslint-enable no-underscore-dangle */
}
