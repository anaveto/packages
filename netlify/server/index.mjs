// The same server on Netlify, for /api only: the page itself comes from Netlify's file servers.
process.env.HOST = '';
// Named through a function, so that Netlify's packer does not follow it: reading through the 21 MB of the engine takes it minutes.
const start = file => import(file);
await start('../../server.mjs');

export const config = {
  path: '/api/*', region: 'fra',
  includedFiles: ['../../server.mjs', '../../http.mjs', '../../track.mjs', '../../live.mjs', '../../ship24.mjs', '../../api/*', '../../dist/*'],
};
