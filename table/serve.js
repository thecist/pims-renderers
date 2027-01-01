import { createServer, loginConfig } from './server.js';

createServer(await loginConfig(process.env), JSON.parse(process.env.PIMS_RENDERER_EDITORS || '[]'),
  JSON.parse(process.env.PIMS_RENDERER_OPERATIONS || '[]')).listen(
  Number(process.env.PIMS_RENDERER_PORT ?? 4173),
  process.env.PIMS_RENDERER_BIND ?? '127.0.0.1',
  () => console.log('Local PIMS renderer ready.')
);
