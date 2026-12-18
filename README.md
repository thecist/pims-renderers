# PIMS renderers

The [table renderer](table/README.md) is a browser client for the public PIMS API. The [type playground](playground/README.md) is a separate offline development tool. Neither requires a database credential or a cloud account.

## Table renderer

From this repository run `npm start` with Node.js 24 or `docker compose up --build -d` with Docker. Open [the local application](http://127.0.0.1:4173/). It can start without any other checkout. To sign in, supply a compatible host address and a token from its trusted issuer.

Only one process can use port 4173. If the previous combined demo is still running, leave it in place until ready to switch. Set `PIMS_RENDERER_PORT` to choose another port for the new server.

## Development

The [typed cell walkthrough](table/README.md#review-a-typed-cell) covers API 2 discovery, field setup, queued edits and review. The table client still works with the original text-only host.

```sh
npm ci --ignore-scripts
npm test
```

The tests cover the table asset server, type aliases, guest results and offline collaboration. Building the optional playground requires an explicit trusted host checkout, verified installation and fingerprint. See the [playground guide](playground/README.md#rebuild-after-installing-a-release). The generated HTML contains package code and stays out of version control. The normal table renderer uses HTTP and has no runtime dependency on the host’s source tree.
