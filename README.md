# PIMS renderers

[Pages for Windows](pages/README.md) is a standalone writing app. [Download the installer](https://github.com/thecist/pims-renderers/releases/latest/download/PIMS-Pages-Setup.exe) for a first installation or update. Device notes work offline. Shared notebooks use a configured PIMS host.

The [table renderer](table/README.md) is a browser client for the public PIMS API. The [type playground](playground/README.md) is a separate offline development tool. Neither requires a database credential or a cloud account.

## Table renderer

Follow the [Cognito managed login guide](table/README.md#cognito-managed-login) and open [the configured renderer](http://127.0.0.1:4174/). Use **Sign in with Cognito** and expand your username to find the subject ID used for grants. Sign out before switching accounts.

Only one process can use the selected callback port. If the previous combined demo is still running, leave it in place until ready to switch. If you change `PIMS_RENDERER_PORT`, register the exact new callback and sign-out URLs in Cognito.

## Development

The [typed cell walkthrough](table/README.md#review-a-typed-cell) covers API 2 discovery, field setup, queued edits and review. A recognized installed release is required for editing. Writers add rows and propose changes. Owners control fields, manual approval and [sharing with accounts and groups](table/README.md#review-sharing). Row and table deletion remain disabled.

```sh
npm ci --ignore-scripts
npm test
```

The tests cover the table asset server, type aliases, guest results and offline collaboration. Building the optional playground requires an explicit trusted host checkout, verified installation and fingerprint. See the [playground guide](playground/README.md#rebuild-after-installing-a-release). The generated HTML contains package code and stays out of version control. The normal table renderer uses HTTP and has no runtime dependency on the host’s source tree.
