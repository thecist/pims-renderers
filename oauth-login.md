# Direct and managed login

PIMS checks signed proofs and scoped sessions. An optional login service can offer a familiar provider chooser and manage upstream credentials. With managed login the renderer receives a session it can use immediately at the requested PIMS host. A service that forwards another provider’s proof to PIMS need not sign its own identity tokens.

## Configure the bundled clients

Choose **one route per renderer deployment**. Register the exact root callback for the renderer origin including the final slash. Use public clients with authorization code and S256 PKCE. Keep secrets out of renderer settings. The three clients share a root callback and then return to their original paths. Sticky desktop has its own registered loopback callback and allows navigation to the configured authorization origin. Use the regular browser if a service requires additional cross-origin redirects.

### Existing Cognito

Keep the existing [Cognito configuration](table/README.md#cognito-managed-login). No migration or metadata publication is needed. Cognito still prompts on explicit sign-in. Its managed login page may itself offer multiple providers.

### Direct OpenID Connect

Use these environment variables with the operator’s public configuration.

```dotenv
PIMS_AUTH_HOST=https://pims.example.org
PIMS_AUTH_CLIENT_ID=registered-public-client
PIMS_OIDC_ISSUER=https://id.example.org/tenant
```

[OpenID Connect Discovery](https://openid.net/specs/openid-connect-discovery-1_0.html) supplies the endpoints at the issuer’s `/.well-known/openid-configuration`. The renderer requests `openid` and exchanges only the returned ID token at the host’s `POST /v1/token`. The host must already trust the exact issuer, signing keys and audience. PIMS verifies the signature. This route needs a compatible RS256 identity token with a single matching client audience, subject, expiry and initial nonce. [OpenID Connect allows refresh responses to omit an ID token](https://openid.net/specs/openid-connect-core-1_0.html#RefreshTokenResponse). This direct route cannot renew without one. A provider access token never substitutes for an identity proof or PIMS session.

### Managed service

Use the following settings instead of a direct issuer.

```dotenv
PIMS_AUTH_HOST=https://pims.example.org
PIMS_AUTH_CLIENT_ID=registered-public-client
PIMS_AUTH_SERVER=https://login.example.org/tenant
```

The renderer reads [RFC 8414 metadata](https://www.rfc-editor.org/rfc/rfc8414.html#section-3) from `https://login.example.org/.well-known/oauth-authorization-server/tenant`. Match the exact server identifier and advertise HTTPS authorization and token endpoints. A revocation endpoint is optional. Metadata, token and revocation endpoints must be reachable from the renderer server. Restart after changing configuration. Conflicting login routes fail startup.

### Optional resource discovery

Set `PIMS_AUTH_DISCOVER=true` for managed login to read [RFC 9728 protected resource metadata](https://www.rfc-editor.org/rfc/rfc9728.html) at `https://pims.example.org/.well-known/oauth-protected-resource`.

```json
{
  "resource": "https://pims.example.org",
  "authorization_servers": ["https://login.example.org/tenant"]
}
```

Omit `PIMS_AUTH_SERVER` when one server is advertised. Select one explicitly if several are listed. A configured choice must appear in the document when discovery is enabled. An explicit server works without resource discovery. Enable discovery only for a trusted host. The resource and authorization server identifiers must match exactly. Discovery does not follow HTTP redirects. The host or a deployment component could serve this optional document. The renderer does not publish it or change the host’s trusted identity issuers. The OAuth server identifier and the issuer of the final identity proof have distinct roles.

## Managed service interoperability

1. Send the user to the advertised authorization endpoint with `response_type=code`, registered client ID, exact redirect URI, random state, S256 challenge, scope and [RFC 8707 resource](https://www.rfc-editor.org/rfc/rfc8707.html). The resource is the PIMS origin without a trailing slash. Use HTTPS. Explicit configuration also accepts an HTTP loopback PIMS host for local development, matching the existing renderer. Resource discovery and all provider endpoints require HTTPS. A remote login service cannot reach a user’s loopback host. The service must use registered, approved resource destinations and must never forward credentials to arbitrary URLs. The service retains any separate table or view restriction in its exchange with PIMS.
2. Validate the one-time callback in the initiating tab. Reject missing or repeated state, duplicate codes and changed login settings. Validate the [authorization response issuer](https://www.rfc-editor.org/rfc/rfc9207.html) when present and require it if advertised. Use a form-encoded code grant with client ID, redirect URI, code, verifier and the same resource.
3. The service obtains a PIMS session with a proof signed by an approved issuer. It must preserve the authorized issuer and subject, renderer client, host, scope, table or view restriction and renewal limits. PIMS bearers are opaque. A renderer can check host acceptance and reported scope bounds. It cannot independently infer the account or hidden restrictions. Use a service you trust to maintain these bindings.
4. Return an [OAuth token response](https://www.rfc-editor.org/rfc/rfc6749.html#section-5.1). This profile requires a directly usable PIMS `access_token`, `token_type` of `Bearer`, and integral `expires_in` from 1 through 900 seconds. Include the granted `scope` when it differs. Use no-store responses. Keep upstream credentials at the service. A service-issued `refresh_token` is optional. Without one the session expires normally.
5. Validate the candidate through an authorized read at the configured host. Never exchange a managed bearer at the identity endpoint. A rejected replacement cannot extend the old deadline. Renewal cannot add scope. A new bearer cannot inherit an approval tied to the previous session.
6. For [refresh](https://www.rfc-editor.org/rfc/rfc6749.html#section-6), send a form-encoded refresh grant to the same service with the current refresh credential, client ID, resource and granted scope. Keep the current credential when a successful response omits a replacement. Discard it when replaced. Follow [RFC 9700 public-client replay protections](https://www.rfc-editor.org/rfc/rfc9700.html#section-4.14). This browser client does not implement DPoP or mTLS. Use a service with rotation for public browser clients requiring that protection.
7. On sign-out forget local state, request deletion of the PIMS bearer and attempt [RFC 7009 revocation](https://www.rfc-editor.org/rfc/rfc7009.html) when advertised. Unsupported or offline services can prevent remote confirmation. Generic OAuth does not assume a provider logout URL or clear another site’s cookies.

The bundled renderers use a server memory store, an HttpOnly cookie and an encrypted tab record. See [renewal limits](table/README.md#active-session-renewal). Without a verified subject, Pages isolates its favorites and auto-submit preferences by managed login. The name of the login service never becomes a user identity.

## Browser-only example

Serve `common/managed.js`, `common/oauth.js`, `common/cognito.js` and `table/cognito.js` as ES modules with the same relative paths. Use a secure context, a fixed registered callback and endpoints that allow the renderer origin via CORS. No Node runtime or build step is required. Only the PKCE transaction uses tab storage. The active credentials stay in memory.

```js
import { managedLogin } from './common/managed.js';

const login = await managedLogin({
  host: 'https://pims.example.org',
  server: 'https://login.example.org/tenant',
  clientId: 'registered-public-client',
  scope: 'read:view',
  redirect: location.origin + '/callback'
});

async function signIn() {
  location.assign(await login.authorize());
}

async function complete() {
  const params = new URLSearchParams(location.search);
  history.replaceState(null, '', location.pathname);
  return login.finish(params);
}
```

Use `const grant = await complete()` only on the callback. Use `grant.current.access_token` at the configured host while `grant.current` exists. The client reports `expiresAt` in milliseconds. Call `await grant.renew()` while active if `grant.canRenew`. Concurrent calls share one renewal. Preserve unsent work on failure. Use `await grant.signOut()` before leaving. A false result indicates incomplete remote confirmation. Scheduling and reload persistence belong to the embedding application. Use `discover: true` to opt into resource metadata.

## Verification

Run `npm ci`, `npm test`, `npm run build` and `npm run test:browser` with a Playwright-supported browser. Set `PIMS_BROWSER_CHANNEL=msedge` for Edge. See the [OAuth checks](test/oauth.test.js), [public client tests](test/public-client.test.js) and [three renderer flows](test/managed-login.browser.js).

Set `PIMS_TEST_HOST` to a matching host checkout and `PIMS_TEST_DATABASE_URL` to a disposable PostgreSQL service. Run `node --test test/managed-login.integration.mjs`. The [integration check](test/managed-login.integration.mjs) uses real PIMS verification and grants. It checks the account, table and scope in an isolated store, rejects a bearer at another workspace, confirms denied writes leave rows unchanged and checks current permissions after revocation. Adapt the test service fixture to test another implementation. Synthetic identities belong only in isolated automated tests.
