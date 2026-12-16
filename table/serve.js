import { createServer } from './server.js';

createServer().listen(
  Number(process.env.PIMS_RENDERER_PORT ?? 4173),
  process.env.PIMS_RENDERER_BIND ?? '127.0.0.1',
  () => console.log('Local PIMS renderer ready.')
);
