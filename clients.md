# Writing in PIMS

First run `npm ci --ignore-scripts` and `npm run build`. The build uses esbuild to prepare each shell for a single request. Markdown formatting loads on the first edit. Plain text remains usable if that module fails. [Third-party notices](http://127.0.0.1:4174/common/licenses.txt) are generated with the client.

Start the [configured renderer](table/README.md#cognito-managed-login). Sign in through Cognito for PIMS access. The registered callback is the root of the local origin. When testing on another approved loopback port with the existing 4174 logout registration, set `PIMS_USE_REGISTERED_LOGOUT=4174`.

Reloading Console, Pages or Sticky in the same tab resumes that renderer’s current PIMS session. Each renderer keeps its own scope. The host checks access again and the original expiry still applies, up to 15 minutes after sign-in. Use **Sign out** before switching accounts. A reload still discards unsent PIMS edits.

## Pages

Open `/pages/`. Choose the workspace name to switch between this device, your host workspace and Shared with me. Only the owner gets a named home workspace from this host. It does not identify which visible views came from a workspace grant. Shared with me therefore groups accessible non-owner views without inventing memberships.

- Create a notebook as the owner, or open one from the sidebar. The initial notebook selection favors Notes. Choose a different view to open text in another table.
- Start with the page title and press Enter. The title is the first line of the same String. The editor keeps Markdown source intact. Slash at the start of a line opens the block menu. Choose Literal slash to enter one there. Use Ctrl B for bold, Ctrl I for italics, Ctrl K for search and Alt N for a new page.
- Use the star for favorites, the list icon for an outline and the page menu for width, font, duplication, Markdown download and saved versions. Favorites are local to the profile.
- **Save to PIMS** adds a row. **Submit** sends the existing cell's proposed changes. Ctrl S invokes the same action. The field policy determines what becomes visible.
- **Settings → Auto-submit** is off by default. Turn it on to send edits to existing pages after two seconds without typing. The preference covers all notebooks for the signed-in account and host in this browser. It never sends a decision or changes a field’s approval policy. Fields with automatic approval still follow their existing policy. A pending submission waits for a decision.
- Create each new page explicitly with **Save to PIMS**. Auto-submit skips device notes, read-only pages, overlapping changes and batches above 64 edits. If delivery is uncertain, retry explicitly. Turning the switch off cancels a scheduled submission. Requests already sent can still finish.
- In a PIMS notebook, open a page and choose **… → Proposals** to review that field’s submissions. The page picker shows counts and links to pending work on other pages. **Version history** shows saved versions. Console has additional tools for revising returned work.
- Choose **… → Field settings** to set approval for future proposals. **More settings** includes the text limits and the required flag. These settings affect the entire column. Pending work still needs its own decision.
- Pages follows the open notebook while the tab is visible. It checks the signed-in host’s change feed about once a second and catches up when you return. A tab can prompt another Pages tab to check sooner. Only the host supplies text. Device notes, Sticky and Console do not use this feed.
- Approved changes update the editor, saved versions and page titles. When an edit is clearly separate from your unsent work, Pages keeps your gestures on the updated text. If they overlap or the result is uncertain, use **View v…** in the footer to inspect the approved text without losing your draft.

In Console, use **…** beside a field name for its settings. A proposal count on a cell opens its review history. Both clients require an authorized owner and a host with the corresponding endpoints for these controls. Other authors can still inspect their own submissions in Console under the existing access rules.

## Sticky

Open `/sticky/`. The plus button starts a note. Search filters the current page of cards. Escape returns to the list. The options menu includes the list, settings and Markdown download. Use Settings for appearance, sign-in and changing notebooks. There is no field ID or manual binding step.

On Windows, set `PIMS_ELECTRON` to your Electron 44 executable and run `sticky/launch.cmd` after the build. The 430 × 540 desktop window starts its own loopback service on port 4197 while open, in a separate profile. The desktop and browser device notebooks are separate. Opening the same signed-in notebook reads the same PIMS records.

## Storage and access

- **On this device** saves notes to local storage in the current browser origin or desktop app profile. They survive reloads in that profile, subject to its storage quota and clearing. People using the same profile can see them. No account or identity is created. Signing in does not upload device notes. Choose a copy action explicitly to transfer text.
- **PIMS** needs a real provider and a verified installed type. Creating a notebook explicitly creates a logical table with a required String 3.0.0 field called Body, default type settings and automatic approval for complete changes. Existing access rules apply. No existing field is rebound. The table and its field are two server requests. If the second fails, finish setup in Console.
- The writing clients show present cells with a recognized String binding or a compatible reviewed text operation. Other fields stay out of the document. Creating a note requires one unambiguous writable multiline field with no additional required fields. Unknown types never become editable by inference. See [input standards](README.md#input-standards).
- Unsent PIMS edits stay in memory. Export or save a device copy before closing. If a session expires with a draft, copy it before reconnecting. An ambiguous add cannot safely be retried without checking the notebook. A retry of an uncertain existing submission uses its original proposal ID.
- The host accepts 64 edit inputs per revision. Consecutive typed insertions can form one run. Larger changes require confirmation before sending the first batch. Continue only if the actual head matches that batch. Use Console to revise returned work. History belongs to PIMS. There is no row or table deletion.
- The managed sign-in detects table and view API generations from the host contract. The earlier host can read and write owner data. Console only offers sharing changes through a host with independent approvals. Pages and Sticky never request grant management.

## Verification

Run `npm test`. Start the hidden UI checks with `electron test/desktop.cjs` after the build. They use isolated fixture data, local callbacks and a separate temporary profile. Run `electron sticky/window.cjs --check-window` for the frameless application check. The original browser suite remains available with `npm run test:browser`.

To test the signed packages, set `PIMS_TEST_HOST` to an appropriate host checkout, `PIMS_TEST_DATABASE_URL` to a disposable PostgreSQL database, and `PIMS_TEST_STRING_TYPES` and `PIMS_TEST_STRING_FINGERPRINT` to a verified 3.0.0 installation and its independent fingerprint. Run `node --test test/host.integration.mjs` against both host generations. Test identities belong only in the automated suites.
