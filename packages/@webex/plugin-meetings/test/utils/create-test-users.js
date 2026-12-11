const testUser = require('@webex/test-helper-test-users');
const testUsers = require('@webex/test-users');

/**
 * Create users and finish optional meeting-site provisioning before SDK registration.
 * @param {Object} options test-user count, Whistler selection, and CIG configuration
 * @param {string} [options.config.postProvisionScopes] extra scopes to request after licensing
 * @returns {Promise<Array>} created test users with post-provisioning tokens
 */
const createTestUsers = async (options = {}) => {
  const config = {
    ...options.config,
    orgId: options.config?.orgId || process.env.WEBEX_CONVERGED_ORG_ID,
  };
  let webexSite = config.webexSite || process.env.WEBEX_SITE;
  let orgAdminAuthorization =
    config.orgAdminAuthorization || process.env.WEBEX_TEST_USERS_ORG_ADMIN_AUTHORIZATION;
  const email = process.env.WEBEX_TEST_USERS_ORG_ADMIN_USER;
  const password = process.env.WEBEX_TEST_USERS_ORG_ADMIN_PASSWORD;
  const provisionMeetingSite =
    !options.whistler && Boolean(webexSite || orgAdminAuthorization || (email && password));

  if (provisionMeetingSite) {
    if (!process.env.IDENTITY_BASE_URL) {
      throw new Error('Meeting-site provisioning requires IDENTITY_BASE_URL');
    }

    const clientId = config.clientId || process.env.WEBEX_CLIENT_ID;
    const clientSecret = config.clientSecret || process.env.WEBEX_CLIENT_SECRET;
    let licenseIds =
      config.licenseIds ||
      (process.env.WEBEX_TEST_USERS_LICENSE_IDS || '').split(/[,\s]+/).filter(Boolean);

    if (!orgAdminAuthorization) {
      if (!email || !password) {
        throw new Error(
          'Meeting-site provisioning requires org-admin authorization or credentials'
        );
      }

      const token = await testUsers.loginTestUser({
        clientId,
        clientSecret,
        cigServiceUrl: config.cigServiceUrl,
        email,
        password,
        orgId: config.orgId,
        scopes: 'webexsquare:admin',
      });

      orgAdminAuthorization = token.authorization;
    }

    if (!webexSite || !licenseIds.length) {
      ({webexSite, licenseIds} = await testUsers.getMeetingTestUserProvisioning({
        authorization: orgAdminAuthorization,
        orgId: config.orgId,
        webexSite,
        licenseIds,
        atlasServiceUrl: config.atlasServiceUrl || process.env.ATLAS_SERVICE_URL,
      }));
    }

    // Generic core-test users have no meeting site, so their tokens can omit this
    // scope. Adding it to shared WEBEX_SCOPE breaks token validation/downscoping.
    // Request it only for these site-provisioned users to read meeting preferences;
    // license assignment itself uses the org-admin authorization above.
    const scopes = new Set(
      (config.scope || process.env.WEBEX_SCOPE || '').split(/\s+/).filter(Boolean)
    );
    scopes.add('meeting:preferences_read');

    Object.assign(config, {
      clientId,
      clientSecret,
      scope: [...scopes].join(' '),
      entitlements: [
        'spark',
        'squaredCallInitiation',
        'squaredRoomModeration',
        'squaredInviter',
        'webExSquared',
        'basicMessage',
        'basicMeeting',
      ],
      forceCreate: true,
      ensureExistsInWebexSites: true,
      syncInWebexSites: [webexSite],
      licenseIds,
      orgAdminAuthorization,
    });
  }

  const postProvisionScopes = (config.postProvisionScopes || '').split(/\s+/).filter(Boolean);
  if (postProvisionScopes.length && !provisionMeetingSite) {
    throw new Error('Post-provisioning scopes require meeting-site provisioning');
  }

  const users = await testUser.create({...options, config});

  if (!Array.isArray(users) || users.length !== (options.count || 1)) {
    throw new Error('Test users not created');
  }

  if (provisionMeetingSite) {
    await Promise.all(
      users.map(async (user) => {
        await testUsers.setPreferredSite({
          authorization: user.token.authorization,
          orgId: config.orgId,
          userId: user.id,
          preferredSite: webexSite,
          identityServiceUrl: process.env.IDENTITY_BASE_URL,
        });

        // CIG issues its initial token before assigning the meeting-site license.
        // Scheduling scopes must be requested only after the host is licensed.
        const scopes = [
          ...new Set([...config.scope.split(/\s+/).filter(Boolean), ...postProvisionScopes]),
        ].join(' ');
        let token;
        try {
          token = await testUsers.loginTestUser({
            clientId: config.clientId,
            clientSecret: config.clientSecret,
            cigServiceUrl: config.cigServiceUrl,
            email: user.emailAddress || user.email,
            password: user.password,
            orgId: config.orgId,
            scopes,
          });
        } catch (error) {
          if (!postProvisionScopes.length) throw error;
          throw new Error(
            `Cannot obtain post-provisioning scopes ${postProvisionScopes.join(' ')} ` +
              `(CIG login status ${error.statusCode || 'unknown'}). ` +
              'Check that the test OAuth client allows them and the host is licensed.'
          );
        }
        const granted = new Set((token.scope || '').split(/\s+/));
        const missing = postProvisionScopes.filter((scope) => !granted.has(scope));
        if (missing.length) {
          throw new Error(`The test OAuth client did not grant scopes: ${missing.join(' ')}`);
        }
        // Keep the original token available for user cleanup if the login fails.
        // eslint-disable-next-line no-param-reassign
        user.token = token;
      })
    );
  }

  return users;
};

module.exports = createTestUsers;
