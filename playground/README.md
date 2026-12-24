# PIMS Type Playground

Open **PIMS-Type-Playground.html** in a desktop browser. The page contains a snapshot of the installed releases, their verified metadata and the QuickJS WebAssembly engine. It works directly from disk without a server, account, database, or network connection. Use synthetic inputs. Treat the HTML as executable code and keep it private if any included package is private.

The collaboration simulator and its example presets model the original API 2 result format. For the resolution list draft, use the [table review workflow](../table/README.md#resolution-lists-in-development) with a recognized test installation. The simulator does not model automatic Return or a list of alternatives with a selected ID.

## Explore collaboration

The file opens on **Collaboration**. You control two authors and one reviewer in a simulation of a single cell. Select a type, then a scenario. Every scenario retains its own draft and history until you reset it or reload the page. **Free play** starts from a common value with empty drafts.

| Try this | What to look for |
| --- | --- |
| **Structured diagram → Partial approval** | Click **Review changes → Approve 1 edit**. The rename to Postgres publishes as v3. Alice removed Jobs, so the creation of Cache and both links stay together in Bob’s returned work. |
| **Bob’s returned work** | Expand **Original view** to see what he saw. Load his Cache input, click **Add edit**, connect API to Cache instead of the missing Jobs node, then load and add the Cache to Database link. **Send revised draft** explicitly publishes the new proposal if the policy allows it. Alternatively **Withdraw** leaves v3 intact. |
| **Structured diagram → Keep edits together** | The same conflict holds the whole submission. Change **Field rules**, switch off atomic mode and recheck. The preview changes, but a settings change alone never approves a waiting review. |
| **Duration → Add or multiply?** | Two authors reached 30 minutes from 15 in different ways. Decide to keep the shared value, explicitly replace it, send work back or reject it. Only the first two create versions. |
| **Duration → Offline catch-up** | Click **Reconnect** for Bob. His two edits from v1 reconcile against Alice’s two commits. The result is 45 minutes at v4. |
| **Duration → Approval cutoff** | Select revision 2 and approve. Bob’s later multiplier comes back for a decision. Load the input, add it to his draft and send again. |
| **TagSet → Two-tag limit** | Submit Bob’s draft. Applying only the first edit would exceed the limit. Applying his full sequence yields `backend` and `urgent`. |
| **TagSet → Keep or remove?** | Only `urgent` can be published independently. In **Allowed choices**, compare `+finance` with `+urgent`. |

Click a shared version to inspect its original proposal, base revision, reconciliation result, decision, effective edits and final value. **Decision log → Retry last delivery** shows the immutable receipt and any later decision. Repeating a delivery never duplicates the commit.

### How the experiment works

- **Field rules** separate the field’s approval policy from its type settings. The default automatically publishes `Apply` and requires approval for `Partial`. You can require approval for both, or allow both automatically. `NeedsReview` always requires a concrete decision. A stale review must be rechecked if the field rules or latest value change.
- **The type** sees only `merge(base, committedEdits, proposedEdits, settings)`. Its ordered histories start at the value the author saw. Committed edits describe actual transitions between successive shared versions. A split identifies remaining positions in the frozen proposal. The simulator limits splits to complete edits. The diagram keeps connected dependencies together. Duration never returns a partial result.
- **The simulated host** checks the split, replays the effective edits on the current value and validates the result. Each accepted result adds one version, even when a reviewer explicitly keeps the shared value. The prior version always stays in the history. Rejection and withdrawal leave the latest value alone.
- **Each author** can keep adding edits during review. A submission freezes the revision being reviewed. Earlier cutoffs are available only when the author offered them before submission and atomic mode permits them. Later edits and held groups return to the author with the original view and a fresh base. Load an input to reuse it deliberately. Returned inputs are never silently reapplied.
- **Autosubmit** attempts delivery after each added edit when eligible. Drafting continues during review and after a return, while automatic delivery pauses. A manual offline queue freezes the selected revision. Use **Queue through** to include later edits, or enable autosubmit to update the queued revision with future edits.

This is an in-memory protocol experiment. It simulates connectivity and roles in one tab. There is no durable offline store, authentication, permission service or real multi-device synchronization. The diagram is a small graph with stable node IDs, up to 12 nodes and directed connections. The adapter in `simulation-types.mjs` uses the two signed releases for their normal value operations. History-based merging, graph behavior, tag restrictions and explicit replacement are experimental. The signed packages and PIMS database remain unchanged.

## Try the two installed releases

Switch to **Type playground** or append `#types` to the file URL to run the original signed APIs.

- **Duration** starts with `{"seconds":900}`. Run `+15m` and expand **interpret** and **diff**. The first records a relative increase. The second describes how to set the resulting value. Click **Use result as current value** to keep editing.
- **Merge** starts Alice and Bob from the same value. With Duration, `+15m` and `*2` both produce 30 minutes, and the package asks for review. Pick **Examples → Combine two additions** to see an automatic merge. Alice's edit commits first. The playground applies the returned edit to her value.
- **TagSet** supports a tag as text, or a JSON edit such as `{"kind":"TagsChanged","add":[],"remove":["study"]}`. Try **Examples → Add versus remove** under Merge.
- **Field settings** lets you change limits, switch off automatic conflict resolution or edit the settings object directly. **Package details** shows its declared schema and the full identity.
- **API console** takes an argument array for one of `describe`, `validate`, `interpret`, `apply`, `diff` or `merge`. For example, pass `[{"seconds":1800},{"maxSeconds":1200}]` to Duration's `validate` to get `false`.
- Press **Ctrl + Enter** to run, or **/** to search by displayed name, alias, ID or version. Selecting a history entry repeats that run. The last 30 runs stay in memory until the tab reloads or you clear them.

## Distinguish releases

The package name is a label. A type's ID comes from its signed creation record. An exact release reference consists of `id`, `version`, `digest` and `manifestDigest`. Both the worker and the host require an exact match. A download location, nickname or short ID never selects executable code.

Click the pencil below a title to give that release a local name. For example, two authors could both publish `duration@2.0.0`. The selector distinguishes their IDs, extends ambiguous prefixes and proposes names such as `duration_b916c74b`. Rename them to `workTime` and `mediaTime`. Same-ID versions can coexist and receive version suffixes when needed. Aliases use JavaScript identifier syntax, are unique in one export, and save by exact pin in browser storage where available. Browser storage for local files may be separate per file, browser or profile. A downloaded binding module is portable.

**Export bindings** downloads `pims-types.mjs`. It exports frozen references using the chosen aliases. Place it beside your developer script. With the initial bindings, the following uses ordinary JavaScript import aliases.

```js
import { duration as focusTime, tagSet as labels } from './pims-types.mjs'

const edit = types.run(focusTime, 'interpret', { seconds: 900 }, '+15m', {})
const next = types.run(focusTime, 'apply', { seconds: 900 }, edit)
const valid = types.run(labels, 'validate', ['study', 'work'], { maxTags: 2 })
```

Here `types` is the registry returned by the PIMS host's `loadTypes`. **Export bindings → Copy example** includes the loader, snapshot fingerprint and a sample call for the selected release. Renaming an import leaves the release pin unchanged. Renaming an export requires updating imports of that export. The module contains no type code. Matching releases must be installed on the recipient's host.

These exported bindings belong to the offline playground. When adding a field through the [table client](../table/README.md#review-a-typed-cell), choose a supported release installed on the host. The field stores its exact pin, settings, presence requirement and approval policy. The playground does not migrate existing fields.

## Rebuild after installing a release

Use Node.js 24 or newer. Install the locked dependencies in this repository and in the trusted host checkout. Run the following from the pims-renderers root in PowerShell with the approved fingerprint for the selected installation.

```powershell
npm ci --ignore-scripts
$hostRoot = Resolve-Path ../PIMS
$fingerprint = $env:PIMS_TYPES_FINGERPRINT
node playground/build.mjs --host $hostRoot --fingerprint $fingerprint --duration $env:DURATION_MANIFEST_DIGEST --tag-set $env:TAG_SET_MANIFEST_DIGEST
```

Use the independently approved fingerprint of an API 2 installation. The two optional example arguments are exact manifest digests from its verified receipt. Omit both for generic editors. The default source is `.pims/types` under the host root. Override it with `--types PATH`. The default output is `PIMS-Type-Playground.html` in the repository root. Use `--out PATH.html` to preserve a previous snapshot.

The builder uses version 1 of the host’s read-only local tooling API to obtain verified modules and the portable guest driver. It uses this project's locked QuickJS dependencies and checks the WebAssembly digest against the host. The worker executes type calls in fresh runtimes. The page records verification at build time. It does not monitor later changes to the installation.

New releases get generic JSON editors. The included examples and friendly result displays are keyed by exact manifest digest. Add examples in `examples.mjs` if desired.

## Tests

```powershell
npm test
node playground/tests/browser.mjs --host $hostRoot --fingerprint $fingerprint --channel msedge
node playground/tests/simulator-browser.mjs --channel msedge
```

The optional browser checks use this repository's Playwright and a local browser. They target the supplied two-package snapshot. The first compares all six operations against the actual registry in a temporary offline browser session and checks aliases, export and the narrow layout. The second exercises all three simulated types, the review and revision flows, retries, field policies, offline edits and mobile layouts. Use `--channel chrome` for Chrome, or omit the channel for Playwright's Chromium.

Third-party license text is embedded in the HTML under **Help → Third-party licenses**.
