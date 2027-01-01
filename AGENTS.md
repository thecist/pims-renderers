# Working on PIMS renderers

For [Pages on Windows](pages/README.md), keep the application ID, profile and storage origin stable. Run the desktop checks in addition to the renderer suite. Never package a connection file or a device profile. Use a reviewed release tag for distribution. The installer must leave the writer in control of closing an open document.

After the initial commit on `main`, start each change on a branch from `main` for review through a pull request. Keep local credentials, generated releases and private conversations out of Git.

Keep each renderer in its own directory. Use the published host API. The playground is an optional development tool. Keep installed package snapshots out of Git. Run `npm test` before committing.

For sharing and revocation the renderer opens one link to an independent, replaceable approval page. Leave the login alone. The external service handles confirmation. Apply only the exact request after the host reports approval to the initiating session. See AUTH-04 through AUTH-07 and `table/sharing.browser.js`.

For every review, check the affected decision IDs against the actual diff, including host dependencies. Publish status, observations, tests and gaps per ID. Obtain maintainer approval before changing permissions, authentication or history policy. Keep private decision sources out of Git.

**Independent review (PROCESS-02).** After opening a PR and after every push, have a separate read-only reviewer examine the full base-to-head diff, decisions and dependencies. Check invalid inputs, denied actions and unchanged state. Record the commit, evidence, skips, risks and findings in the PR description. Reproduce and resolve findings, then review the new head again. If agents are unavailable or prohibited, label the separate self-review and its limitation. Leave merging to the maintainer.

Use a configured provider for interactive sign-in. Cognito is the first implemented integration. Synthetic identities are for isolated automated tests. Run `npm run test:browser` to check RENDER-01, ACCESS-07–09 and REVIEW-04–06. Unfamiliar fields stay read-only unless the renderer recognizes a declared and independently reviewed operation (RENDER-14). A table is a view. Writers can add rows and submit cell edits. Owners alone can create views, modify fields, review and manage access. Support the same confirmed changes for accounts and manual groups. Distinguish group access from individual grants to its current members. Keep deletion unavailable pending recovery design.
