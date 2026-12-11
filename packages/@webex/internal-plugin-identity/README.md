# @webex/internal-plugin-identity

Internal Webex SDK plugin for generating client identity credentials and obtaining signed
certificates from the Webex Certificate Authority. Credentials are cached per contact for the
lifetime of the Webex client instance.

The plugin self-registers when imported and is available as `webex.internal.identity`. Meetings
uses `getCredentials(contactId)` and `getTrustAnchors()` when joining E2EE meetings.

Set customer CA roots with `setUserIdentityRoots({userIdentityRootsPem})`. Pass one or more
concatenated PEM root certificates. Pass an empty string to clear them.

Register a customer certificate provider to issue certificates for SDK-generated identity keys:

```js
webex.internal.identity.setUserIdentityCertificateProvider({
  async issueCertificate({contactId, identity, csrPem}) {
    // Send the contact ID, email identity, and CSR to the customer CA service.
    return {certificateChainPem};
  },
});
```

The SDK keeps the generated private key and combines customer-issued credentials with Webex-issued
credentials when available. `contactId` is the SDK lookup ID; the certificate identity is provided
separately as `identity.email`.
