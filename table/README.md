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

Sign in with Cognito. As the owner, open **New field** and choose **Duration** or **Tags**. Each new field needs a verified type that this renderer supports. An empty catalog disables creation. You can set a limit, restrict tags to a list and choose when to require approval. Add required fields before creating any rows.

The [3.0.0 packages](https://github.com/thecist/pims-types/releases/tag/v3.0.0) use the same type API as 2.0.0 but need separate editor support. If only those releases are installed, this table shows read-only placeholders for their fields and disables **Add field**. Use a compatible API client for String values and review. Keep the exact packages for older fields installed.

### Resolution lists in development

An exact registered editor pin and an installation with `mergeFormat: "pims.resolutions.v1"` enable the additional approval presets. The owner can allow automatic return explicitly. The default still covers only a full Apply. Unrecognized releases remain read-only.

In **History and review**, a type selection awaiting approval differs from a type that left the decision open. Reviewers can resolve a pending revision only through an offered option, even if the type offers just one Return. Generic keep, accept-proposal and return buttons are unavailable for lists. Reject and Withdraw close the revision without changing the cell. If a cell was cleared and filled again, the host can request a fresh revision instead of merging across the gap. The client sends the choice ID with the reviewed revision and head. Editing an option requires a separate proposal. A Return keeps the version unchanged. A Partial commits only the safe changes. To continue, choose **Revise locally**. The draft restores the original outstanding operations. If a returned tag no longer fits, use **Undo last tag edit**, free a slot, then add the tag again. Review the new revision before submitting.

### Tags

Click a tags cell to open its picker. Choose an existing tag or type a name and press Enter. Unrestricted fields suggest other tags from the same column. A restricted field offers its allowed tags. Arrow keys move between options. Use × or Backspace in an empty search to remove a tag. On the original signed release, typing the exact name of a selected tag and choosing **Keep** explicitly asks to retain it, even if a concurrent edit removes it.

For a reviewed TagSet pin with `interpretFormat` set to `pims.operations.v1`, an already selected tag is neutral. The picker omits **Keep**. The host preserves each submitted input and its ordered operations. A partial revision restores only the outstanding operations, even when several tags came from one paste. A full return keeps the complete submission in history. **Revise locally** uses the host’s optional retry draft so that neutral changes stay out of a fresh submission. If no suggestion is available, use the original submission to prepare a fresh edit. A retry with more than 64 operations can use a single ordered tag input.

Click away or press Escape to leave a private draft in this tab. **Submit** sends the selection through the field’s approval rules. **Review changes** opens the full editor to queue work separately. With no changes, use **History and review** to see previous versions and decide proposals. A search alone never submits a change.

When adding a row, an untouched optional field stays empty. Adding and then removing the last tag saves an empty set. That differs from clearing a saved cell. On a required field an empty tag set is a valid value. The host enforces the configured rules.

### Duration

Enter hours, minutes or seconds. For instance, enter 15 in the minutes box and add the row. An explicit zero saves a duration of zero seconds. A completely blank optional field stays empty.

Open that cell, choose **Add** and enter 5 minutes. The preview shows 20 minutes. Use **Set to**, **Subtract** or **Multiply by** for other kinds of changes. **Add step** combines several instructions in order. A preview describes your draft on its own starting value. The host reconciles it with intervening work.

### Drafts and review

1. Try **Queue revision**, then enter a different change before selecting **Submit queued revision**. Only the queued instructions are sent. The later change stays in the draft.
2. On a field that requires review, submit two proposals from the same version. Approve one and compare the other preview with its original proposal. Choose the current value, the exact proposal or an offered resolution when available. A different change needs its own proposal.
3. Reopen a returned or partially approved revision with **Revise locally**. Only unresolved steps return after a partial approval. Check the draft and submit explicitly.
4. Grant a second account read access under **Sharing**. That account can inspect committed values. Give a writer edit access to add rows and submit revisions. Owners control fields, creation, manual review and sharing. Row and table deletion remain disabled until recovery and retention are designed.

Refresh is manual. Drafts and queues stay in memory for this connected tab and disappear on reload or disconnection. If a write succeeds and the following refresh requires sign-in, the status confirms the saved action. Sign in again to inspect it before sending further edits. The separate offline playground is independent.

## Review sharing

Use a format 5 host with independent approval configured. Open **Sharing** as the owner. Set an allow or deny on this view or all current and future workspace views. **Edit** includes reading. A read deny hides the view and blocks edits. A write deny blocks editing even when another grant would allow it. Confirm removal to lift a deny before it expires.

Use **Accounts** to enter one verified subject per line. Under **Manage workspace groups**, create a group or add or remove named accounts. **Group** follows membership. **Current members as individuals** copies the members into an editable list. Remove your own account if present. Only the listed accounts receive individual rules. Editing the list leaves group membership unchanged. Check the exact list on the independent page. Membership changes also show which group rules are affected.

**Apply by** limits when this tab can use the approval. **Rule ends** controls how long the rule lasts. The first defaults to session end and the second to until revoked. Dates entered here use your local time. A fresh login can use surviving grants.

Choose **Review rule** or **Revoke**. Keep the original tab open and check the approval site's address, signed-in account, resource, recipients and times. If the browser blocks the new tab, choose **Open approval page**. The external site can reuse the existing login. Choose **Approve** or **Cancel** there. The original tab checks the host and applies the exact request once. Use the host's grant list to check the result after a lost connection.

Closing the new tab leaves the request pending. **Stop waiting** stops this renderer. End the PIMS session to invalidate unused requests. Signing out preserves grants already in effect. Older hosts that accept direct sharing writes need an upgrade.

## Supported editors

If another revision arrives or the proposal closes while you are drafting, the editor preserves your work and offers **Use draft for a new proposal**. Nothing is submitted automatically. During delivery you can keep typing. Discard and other cell actions wait for the response.

The renderer recognizes the exact signed Duration and TagSet 2.0.0 pins in [editors.js](editors.js) and any additional builds of those editors approved by the operator. The binding must include settings, a required flag and an approval policy. All four pin components and the verified catalog entry must agree. An unfamiliar type displays a read-only placeholder. Its raw value, settings and edit panel stay hidden. An unknown optional field is omitted on row creation. A required one blocks creation. A supported sibling field remains usable.

To test an independently reviewed build of these same editors, the renderer operator can set `PIMS_RENDERER_EDITORS` to a JSON array. Each element must include `editor` (`duration` or `tag-set`), `id`, `version`, `digest` and `manifestDigest` from a trusted pin. These are public settings. Do not derive them from an unfamiliar host's catalog. This setting cannot change any stored binding or host permission.

Run `npm test` and `npm run test:browser` from the repository root. The latter uses Playwright with local fixture data. Install Chromium with `npx playwright install chromium` or set `PIMS_BROWSER_CHANNEL=msedge` for installed Edge.

## Other trusted issuers

A renderer deployed without any Cognito settings can also accept a host address and a signed JWT from that host’s configured provider. A partial Cognito configuration fails at startup. Keep the host address and identity private to their intended deployment.
