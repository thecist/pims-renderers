# Start the PIMS renderer

The renderer is a local web app. Start it on the device where you want to use it, then choose a compatible PIMS host in the browser. All commands below run from the repository root.

## With Docker Compose

Start Docker, then run the following command.

```sh
docker compose up --build -d renderer
```

The renderer reads only the host’s HTTP API. Its Compose project is independent of the database and issuer.

## With Node.js

With Node.js 24 installed, the renderer can also run directly.

```sh
npm run renderer
```

This starts a static file server using Node's built-in modules. Keep the terminal open while using it. Choose one startup method per port.

## Cognito managed login

Use a dedicated public app client for the PIMS host. Configure the Cognito domain with managed login and enable the authorization code grant with the `openid` scope. Register exactly `http://127.0.0.1:4174/` for both the callback and sign-out URLs. Use HTTPS beyond loopback. The host must trust this pool, validate `token_use=id` and expect this app client ID as its audience.

Create a private `.env.cognito` file in the repository root. Replace the example pool, client and domain prefix. The prefix is the part before `.auth.` in a Cognito domain. All four sign-in settings are public configuration. Keep passwords, AWS credentials and client secrets out of this file.

```dotenv
PIMS_RENDERER_PORT=4174
PIMS_COGNITO_HOST=http://127.0.0.1:8081
PIMS_COGNITO_POOL_ID=us-west-2_Example
PIMS_COGNITO_CLIENT_ID=exampleclientid
PIMS_COGNITO_PREFIX=example-prefix
```

Run one of the following commands.

```sh
docker compose -p pims-cognito-renderer --env-file .env.cognito up --build -d --wait
# Or run the local server with Node
node --env-file=.env.cognito table/serve.js
```

Open [the configured renderer](http://127.0.0.1:4174/) and choose **Sign in with Cognito**. The window returns to PIMS after sign-in. Expand your username to see your subject ID for sharing. Use **Sign out** before changing accounts. It requests termination of the current PIMS session and sends the browser through Cognito logout. Closing the tab alone leaves the server session valid until expiry.

The renderer reads only public settings from its own `/auth.json`. It binds the PKCE verifier, state and nonce to the tab, callback, client, issuer, domain and PIMS destination for up to ten minutes. It requests a fresh sign-in each time. The host verifies the ID token at `POST /v1/token`. Only the short-lived PIMS bearer is used for table requests. The renderer keeps it in memory and discards the provider tokens. No automatic refresh is enabled.

## Review a typed cell

Sign in with Cognito and use verified subject IDs for sharing. Each account can find its ID under its username.

1. Use a host with an installed API 2 package. As the owner create a table and select a release under **Field type**. With Duration try settings `{"maxSeconds":7200}`, manual approval and a required field. Add required fields before creating any rows.
2. Enter `{"seconds":900}` for the initial value and add the row. A blank optional input leaves the cell empty. JSON `null` is a value if the type accepts it.
3. As owner, open the cell, enter `["+5m"]` and queue the revision. Try typing `["+7m"]` before submitting the queue. The second edit stays in a local draft. Approve the first submission under your own account.
4. Submit two proposals from the same version. Approve one and compare the other preview with its original proposal. For a conflict on a present value, select the current value, the exact submitted value or an offered type choice. Enter different work as a new proposal. A returned or partial revision requires explicit resubmission.
5. Grant the second subject read access in Sharing. That account can inspect committed values. Only owners can write, submit or decide. Neither rows nor tables can be deleted until recovery and retention are designed.

The host handles type execution and authorization. This first UI takes JSON values and ordered JSON instructions. It requires manual refresh. Drafts and the queue are kept in memory for the connected session and are cleared on disconnect or page reload. You can revise only the latest eligible submission. If a write succeeds and the following refresh requires sign-in, the status confirms the saved action. Sign in again to inspect it before sending any further edits. The separate offline playground remains independent.

## Supported editors

If another revision arrives or the proposal closes while you are drafting, the editor preserves your text and offers **Use draft for a new proposal**. Nothing is submitted automatically. During delivery you can keep typing. Discard and other cell actions wait for the response.

The built-in text editor and the exact signed Duration and TagSet 2.0.0 pins in [editors.js](editors.js) are recognized. All four pin components and the verified catalog entry must agree. An unfamiliar type displays a read-only placeholder. Its raw value, settings and edit panel stay hidden. An unknown optional field is omitted on row creation. A required one blocks creation. A supported sibling field remains usable.

To test an independently reviewed build of these same editors, the renderer operator can set `PIMS_RENDERER_EDITORS` to a JSON array. Each element must include `editor` (`duration` or `tag-set`), `id`, `version`, `digest` and `manifestDigest` from a trusted pin. These are public settings. Do not derive them from an unfamiliar host's catalog. This setting cannot change any stored binding or host permission.

Run `npm test` and `npm run test:browser` from the repository root. The latter uses Playwright with local fixture data. Install Chromium with `npx playwright install chromium` or set `PIMS_BROWSER_CHANNEL=msedge` for installed Edge.

## Other trusted issuers

A renderer deployed without any Cognito settings can also accept a host address and a signed JWT from that host’s configured provider. A partial Cognito configuration fails at startup. Keep the host address and identity private to their intended deployment.
