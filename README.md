# PIMS renderers

[Pages for Windows](pages/README.md) is a standalone writing app. [Download the installer](https://github.com/thecist/pims-renderers/releases/latest/download/PIMS-Pages-Setup.exe) for a first installation or update. Device notes work offline. Shared notebooks use a configured PIMS host.

## Subscriptions and delivery

On the format 8 host, open a table in Console. As owner, use **Configure delivery** to name a webhook and its destinations. Copy the method ID to the external worker. Use **Review worker grant** with that worker’s separate provider subject and approve the exact method in the trusted approval app. **Sharing** lists the grant for revocation. Keep signing keys and network addresses in the external process.

With read access, open **Subscribe to changes** when an authorized method is available. Select one field or all fields, then choose the settings advertised by that method. Saved subscriptions continue after sign-out while current permissions allow delivery. Each notification contains a cell address and committed version. Use **Unsubscribe** to cancel pending work. Polling remains available. Older hosts hide these controls.

## Configured actions and live positions

In **Configure actions**, **Follow the field’s current rules** inherits the target field’s policy. **Choose for this action** replaces it for this registration only. Check any of Apply, Partial or Return to allow that outcome automatically. Leave all unchecked to require review. A type with no selected outcome still needs review. An action may also ask for a human decision. Only owners configure this. Runners see the invocation ID and acceptance. Ordinary edits continue under the field policy. Use the accompanying format 8 host for registration approval and preview support.

Run `npm ci`, `npm run build` and `npm run test:types`. Set up the [managed renderer](table/README.md) with a real configured provider. Switch to a separate development origin or stop the previous renderer before reusing its port. Keep the callback and host origin consistent. This source tree contains no credentials.

Console detects the host contract. With a supporting host, **Run an action** is available even when no table is shared. **Configure actions** lets an owner inspect an installation, bind a field and row, name caller-visible rows, and choose fixed, caller or saved-property inputs. **Sharing** lets the owner submit a specific set of registration grants under the existing independent approval. Opening **Live positions** on a saved value shares only a caret or relative pointer with current readers. Close it to stop sending.

An unfamiliar type without compatible operations gets a generic read-only presentation. JSON Forms Core generates local layouts, and the renderer creates text-safe controls. Approved shared operations can still enable editing. A value schema alone never enables writing.

The optional developer helper in `table/records.js` wraps an authorized row snapshot. The typed value, its display and operation input remain separate. The `ValueOf` and `ActionInputs` types in `table/schema-types.d.ts` infer the supported subset from literal schemas. Untyped data stays unknown. See [typed example](test/typed-record.ts).

```ts
import {record} from './table/records.js'
import type {ValueOf} from './table/schema-types.js'
const duration = {type:'object',properties:{milliseconds:{type:'integer'}},
  required:['milliseconds']} as const
const cell = record<{time:ValueOf<typeof duration>}>(table,row).field('time')
const data = cell.value()
const label = cell.display(v => String(v.milliseconds / 60000) + 'm')
```

Here `time` stands for the actual field ID. Use the host's saved cell path for a fresh value or proposal history. Record bindings are always resolved by the host. Run `node examples/build-lab.mjs` after the build to generate an offline field and request preview. No sign-in or network connection is needed for that file.

`npm test` includes the core, static server, permission selection, session, input control, unknown-field and DOM fixture tests. With isolated test inputs available, run `node --test test/action.integration.mjs test/host.integration.mjs explorer/host.test.mjs` as described in [Explorer](explorer/README.md).

One local server offers three clients. [Console](table/README.md) at `/` exposes tables, typed inputs, history, review and supported sharing functions. [Pages](clients.md#pages) at `/pages/` is a workspace editor. [Sticky](clients.md#sticky) at `/sticky/` opens a compact notebook. The [type playground](playground/README.md) remains separate. No client needs a database credential.

Use Node 24 or later. Run `npm ci --ignore-scripts` and `npm run build` before starting the server or building the Docker image. Follow the [login setup](table/README.md#cognito-managed-login). Run `node --env-file=.env.cognito table/serve.js`. [Client behavior and checks](clients.md)

## Input standards

In Console, expand **Developer tools** and **Installed releases**. A release that declares input standards offers a list of exact claims and a JSON download. The download reads the configured host and verifies the content digest against its catalog. A separate trusted pin establishes approval for reuse. Ordinary editing, startup and legacy releases need no external standards service.

[Operation lookup](table/standards.js) accepts a field, the installation catalog and a renderer-reviewed `{id,kind,digest}` operation. It verifies the complete field pin against the installed API 2 catalog and checks the exact operation. A new type that implements a reviewed operation needs no new renderer entry. A group is already expanded by the host. A renderer can expose only the interactions it supports. Downloading a definition grants no editor or data access.

Pages and Sticky also preserve the captured range in the plain text editor before the optional Markdown editor loads. [Regression tests](test/startup.test.js) cover original positions, repeated text and Unicode.

For existing text, Console, Pages and Sticky send zero-based, end-exclusive visible-character positions using bundled Unicode 17.0 segmentation. The optional `x-pims-length` annotation powers the shared [length display](common/length.js). With just a bound show “Maximum 100”. An optional unit adds “characters”. Compute a live count only for a known measurement, independent of the operation's position unit. Console previews the entire edited text and shows saved counts even in read-only mode. Pages and Sticky show the count alongside the editor and fall back to the limit for unfamiliar measurements. Use the type's `valueLength` or `proposedLength` only for the exact field, binding and value it measured. A later draft keeps its own display. The type validates each result. For an unfamiliar release, Console exposes individual matched actions, including structured tag changes and whole-millisecond adjustments. Pages and Sticky retain local drafts if any text operation is unsupported. Type-specific controls for settings, creation, clearing and internal edit replay require their own adapter.

Set `PIMS_RENDERER_OPERATIONS` to a JSON array of independently reviewed `{id,kind,digest}` records before starting the renderer. Each digest pins the complete signed operation envelope. The renderer serves this list from its own origin at `/operations.json`. Keep it empty until operations are reviewed. Never generate it from the target host's catalog. [Release matching](table/editors.js) also preserves the existing exact adapters. Tests use temporary signatures only. To reproduce the vendored segmentation helper from a trusted sibling type build, run `node scripts/sync-graphemes.mjs`. The normal build needs no sibling repository or type download.


## Login options

Use [direct OpenID Connect or a managed OAuth service](oauth-login.md) with Console, Pages and Sticky. Existing Cognito configuration still works. A managed service can offer a shared login interface and return a ready-to-use PIMS session. The guide covers discovery, resource selection, renewal, the browser client and interoperability tests.

## Table renderer

Follow the [Cognito managed login guide](table/README.md#cognito-managed-login) and open [the configured renderer](http://127.0.0.1:4174/). Use **Sign in with Cognito** and expand your username to find the subject ID used for grants. Sign out before switching accounts.

Reloads reuse the current session. See [active session renewal](table/README.md#active-session-renewal) for the renderer server, timeout settings and sign-out behavior.

Only one process can use the selected callback port. If the previous combined demo is still running, leave it in place until ready to switch. If you change `PIMS_RENDERER_PORT`, register the exact new callback and sign-out URLs in Cognito.

## Development

The [typed cell walkthrough](table/README.md#review-a-typed-cell) covers API 2 discovery, field setup, queued edits and review. Editing uses a recognized release adapter or a shared verified operation. Writers add rows and propose changes. Owners control fields, manual approval and [sharing with accounts and groups](table/README.md#review-sharing). Row and table deletion remain disabled.

```sh
npm ci --ignore-scripts
npm test
```

The tests cover the table asset server, type aliases, guest results and offline collaboration. Building the optional playground requires an explicit trusted host checkout, verified installation and fingerprint. See the [playground guide](playground/README.md#rebuild-after-installing-a-release). The generated HTML contains package code and stays out of version control. The normal table renderer uses HTTP and has no runtime dependency on the host’s source tree.
