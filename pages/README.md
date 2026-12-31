# PIMS Pages for Windows

[Download the latest Windows x64 installer](https://github.com/thecist/pims-renderers/releases/latest/download/PIMS-Pages-Setup.exe) · [Releases and checksums](https://github.com/thecist/pims-renderers/releases/latest)

Run **PIMS-Pages-Setup.exe**, then open **PIMS Pages** from Start. The same installer updates an existing copy. In **Settings**, the installed version appears above **View latest release** and **Download latest installer**. Save work and close Pages before running setup. The installer refuses to force-close a running app or install an older version. It keeps device data when updating or uninstalling. Current builds are unsigned and Windows may show an unknown publisher warning.

## Write on this device

Start typing. The first line is the page title. Use **Ctrl K** for search, **Alt N** for a new page, **Ctrl S** to save, and **/** at the start of a line for commands. Use the star for favorites and the page menu for a Markdown copy. **Settings** offers themes, a serif font and a wider page.

**On this device** autosaves to the app profile under `%APPDATA%\PIMS Pages`. Anyone with access to this Windows profile may be able to read those notes. Export important work with **Download Markdown**. The app does not import an existing browser profile. Signing in leaves device notes local. To transfer one, explicitly choose **Copy to** in the page menu.

## Connect to a workspace

Choose **Connect to PIMS** and select a trusted renderer connection file. Check the host and sign-in authority before accepting. The host and provider must be reachable. A local Docker host may need starting separately. Use **Settings → Choose PIMS connection file** while signed out to change connections. Pages keeps the public settings outside its installation folder.

Operator setup uses the existing renderer environment file format. Use a public client with the authorization code flow and PKCE. Register the exact login callback `http://127.0.0.1:4196/` and allow that origin on the PIMS host. Pages serves that origin inside its own window. It does not listen on a network port. For Cognito use the [renderer configuration](../table/README.md#cognito-managed-login) with these fields.

```dotenv
PIMS_COGNITO_HOST=http://127.0.0.1:8081
PIMS_COGNITO_POOL_ID=us-west-2_Example
PIMS_COGNITO_CLIENT_ID=example
PIMS_COGNITO_PREFIX=example
```

Replace the examples with the deployment's public identifiers. Register the callback as the sign-out URL too, or set `PIMS_USE_REGISTERED_LOGOUT=4174` for the existing `http://127.0.0.1:4174/` logout registration. For direct OIDC use `PIMS_AUTH_HOST`, `PIMS_AUTH_CLIENT_ID` and `PIMS_OIDC_ISSUER`. For managed OAuth replace the issuer with `PIMS_AUTH_SERVER` or enable HTTPS discovery with `PIMS_AUTH_DISCOVER=true`. Never include client secrets, database credentials, passwords or tokens. External identity redirects outside the configured login origin are blocked.

Operators can supply `PIMS_RENDERER_OPERATIONS` as a JSON array of independently reviewed `{id, kind, digest}` records. Each digest pins a complete operation envelope. Check the pins before accepting a connection. Leave the list empty unless reviewed. An advertised operation alone does not enable editing.

The workspace menu separates device notes, the owner's workspace and shared views. **Save to PIMS** creates a new row. **Submit** sends a proposal. Optional auto-submit sends edits to existing pages after two quiet seconds. Field approval rules still apply. Only authorized users can review proposals and adjust field settings. Approved edits appear live while the window is visible. Check an overlapping change before submitting. Unsent PIMS edits live in memory. Save a device copy or export them before closing. A reload can resume an active session. Closing the app ends its local renewal process.

## Build and verify

Use Windows x64 with Node 24 or newer from the repository root.

```powershell
npm ci --ignore-scripts
npm --prefix pages/windows ci --ignore-scripts
node pages/windows/node_modules/electron/install.js
npm test
npm run pages:windows
npm --prefix pages/windows test
```

The installer is in `pages/windows/dist/`. The hidden tests use an isolated temporary profile and a local identity fixture. The [workflow](../.github/workflows/pages-windows.yml) also runs browser tests and exercises the installed archive before and after a version change on a disposable Windows runner. The baseline uses the current code with earlier installer metadata.

For a release, bump the version in `pages/windows/package.json` and its lockfile, review the diff and tests, then push a matching `pages-vX.Y.Z` tag on the chosen commit. Only the tag job publishes. It attaches the installer and its SHA-256 checksum to GitHub Releases. Keep this asset name and the app ID stable. Do not commit generated installers, profiles or connection files.
