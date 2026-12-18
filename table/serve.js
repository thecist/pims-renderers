import { createServer } from './server.js';

createServer({
  hostPort: Number(process.env.PIMS_DEMO_HOST_PORT ?? 8080),
  issuerPort: Number(process.env.PIMS_DEMO_ISSUER_PORT ?? 4100)
}).listen(
  Number(process.env.PIMS_RENDERER_PORT ?? 4173),
  process.env.PIMS_RENDERER_BIND ?? '127.0.0.1',
  () => console.log('Local PIMS renderer ready.')
);
