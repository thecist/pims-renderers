import http from 'node:http';
import { renewalRoutes } from '../common/renewal.js';

export function createServer(config, _, options) {
  return http.createServer(renewalRoutes(config, options));
}
