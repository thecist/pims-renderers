# PIMS API Explorer

Open [API Explorer](http://127.0.0.1:4198/) alongside [Pages](http://127.0.0.1:4196/pages/). Use [Console](http://127.0.0.1:4196/) to inspect a table, review submissions or check a field’s approval policy. [Sticky](http://127.0.0.1:4196/sticky/) opens the same PIMS notebook after its own sign-in.

## Try one edit

1. In Explorer, select **Health** or **OpenAPI** to read the public endpoints. **Use this request in JavaScript** shows a runnable example for a public URL. [API guide](http://127.0.0.1:8081/docs) · [Host contract](http://127.0.0.1:8081/openapi.json)
2. Choose **Sign in with Cognito** in Explorer. It requests a read-only PIMS session. Choose **Tables**, then a table such as Inventory. **Rows** makes row and field selectors available for **Cell history**. The response area shows the host’s JSON. **Copy URL** omits the session. For a protected example in your own program, use its own scoped session in `accessToken`. Keep tokens out of URLs and source files.
3. Choose **Watch events** on the table, or open **Events**, choose a table and press **Watch**. Starting at 0 reads visible history. Pause after catching up. The cursor is the last change you received for this table. Gaps are normal. Treat it as a string.
4. In Pages choose **Connect to PIMS** and open the same table from the workspace menu. **On this device** is separate. To see a new event, submit a real edit you want to keep on an existing page. A manual field needs an authorized decision in Pages or Console. **Auto-submit** sends proposals only. A new page saved with **Save to PIMS** creates a row immediately. Row and table deletion remain disabled.
5. Return to **Events** and choose **Resume**. Expand a `cell` event and select **Read version**. This reads the version recorded by that event, even if the page has since changed again.

| Request | What to look for |
| --- | --- |
| `GET /v1/tables` | Accessible tables and IDs |
| `GET /v1/tables/{tableId}` | Field IDs, bindings and settings |
| `GET /v1/tables/{tableId}/rows` | Row IDs and the current values keyed by field ID |
| `GET /v1/tables/{tableId}/changes?after=0` | Up to 100 visible changes followed by `nextCursor` |
| `GET /v1/tables/{tableId}/rows/{rowId}/cells/{fieldId}` | Current value, history and proposals visible to this session |
| `GET /v1/tables/{tableId}/rows/{rowId}/cells/{fieldId}/versions/{version}` | One saved version |

## Events and signals

On the new host, add `/signals` to a saved cell address in Requests to read current anonymous markers from other authorized sessions. The Explorer never publishes to this endpoint. Use Console’s **Live positions** panel to send positions. The running compatibility host may lack this route. Check its OpenAPI page first.

An owner approving a manual String proposal can see `submitted`, `cell` and `applied`. A reader sees only `cell` in this example. A submission or return can advance an authorized change cursor without producing a new value. Read the exact version before using an event to drive work.

Explorer polls while the Events tab is visible, then catches up on return. Pause preserves progress in that tab. Reset starts from zero. Changing tables, signing out or reloading discards the stream. Only the latest 200 events are displayed. The stream has no durable worker checkpoint. Host import can assign fresh cursors, so a cursor alone cannot identify work across a move.

**Signals** lets you move a caret in a fixed sentence. The receiver gets only a numeric position through an in-tab MessageChannel. It expires after four seconds of inactivity. No PIMS text, identity or signal goes to another client. This is a design experiment. It does not add a presence service or show who is editing a real page.

## Run locally

If the preconfigured Docker container has stopped, run `docker start pims-api-explorer-local`. To stop just this viewer, run `docker stop pims-api-explorer-local`. The PIMS host must be available at `http://127.0.0.1:8081`. The app uses the existing Cognito login and the registered logout destination on port 4174. Sessions expire in at most 15 minutes. Sign in separately in each renderer.

To run the source directly instead of the container, use Node.js 24.2 or later in the package root. Use the same trusted renderer configuration containing the public settings `PIMS_COGNITO_HOST`, `PIMS_COGNITO_POOL_ID`, `PIMS_COGNITO_CLIENT_ID` and `PIMS_COGNITO_PREFIX`. The callback is `http://127.0.0.1:4198/`. No sign-in secrets or settings file are bundled.

```powershell
node --env-file=.env.cognito explorer/server.mjs
```

Run `npm test` from the package root for the core, static server, session and isolated UI checks. The standalone package needs no npm dependencies. The separate signed integration suite runs with `node --test explorer/host.test.mjs` when the host source, disposable PostgreSQL URL, signed installation and independent fingerprint are set in `PIMS_TEST_HOST`, `PIMS_TEST_DATABASE_URL`, `PIMS_TEST_STRING_TYPES` and `PIMS_TEST_STRING_FINGERPRINT`. Use an isolated test database. The integration suite creates and drops a temporary schema.
