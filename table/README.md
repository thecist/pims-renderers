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

## Review a typed cell

The server accepts `PIMS_DEMO_HOST_PORT` and `PIMS_DEMO_ISSUER_PORT` to set the suggested loopback endpoints. The browser remembers a previously chosen host. Verify the address before connecting. Local example tokens are for development only.

1. Connect to a host with an installed API 2 package. As the owner create a table and select a release under **Field type**. With Duration try settings `{"maxSeconds":7200}`, manual approval and a required field. Add required fields before creating any rows.
2. Enter `{"seconds":900}` for the initial value and add the row. A blank optional input leaves the cell empty. JSON `null` is a value if the type accepts it.
3. In Sharing, allow a second subject to propose. Connect as that subject in a separate window and open the cell. Enter `["+5m"]`, queue the revision and try typing `["+7m"]` before submitting the queue. The second edit stays in a local draft.
4. As the owner, open or refresh the cell. Check the proposed and reconciled values before approving. The author can withdraw work or revise it locally. A returned or partial proposal needs an explicit new submission. To test stale edits, submit two proposals based on the same version and approve them one by one.

The host handles type execution and authorization. This first UI takes JSON values and ordered JSON instructions. It requires manual refresh. Drafts and the queue are kept in memory for the connected session and are cleared on disconnect or page reload. The separate offline playground remains independent.

## Connect to a host

1. Open the [renderer](http://127.0.0.1:4173/). The connection screen works even before a host is running.
2. Enter the host address. The local demo defaults to `http://127.0.0.1:8080`. For a remote deployment, enter its HTTPS origin.
3. Obtain a signed identity token from the issuer trusted by that host. For the [local host setup](https://github.com/thecist/PIMS/blob/main/host/README.md), select `owner` in the [demo issuer](http://127.0.0.1:4100/) and copy the token.
4. Paste the token and choose **Connect**. The renderer exchanges it for a short-lived PIMS session and displays the tables available to that identity. The footer shows the estimated end of this sign-in in your local time. Reconnect with a fresh identity token when prompted. Closing the page clears the session from memory.
