import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { existsSync } from 'node:fs';
import { Hono } from 'hono';
import { createApp } from './app.js';
import { readConfig } from './config.js';

const port = Number(process.env.PORT ?? 8787);
// Only this computer can reach the app unless HOST is set on purpose.
const hostname = process.env.HOST ?? '127.0.0.1';

const app = new Hono();
app.route('/', createApp(process.env));
if (existsSync('dist/index.html')) {
  app.use('/assets/*', async (c, next) => { await next(); c.header('cache-control', 'public, max-age=31536000, immutable'); });
  app.use('*', serveStatic({ root: './dist' }));
  app.get('*', serveStatic({ path: './dist/index.html' }));
}

serve({ fetch: app.fetch, port, hostname }, () => {
  const settings = readConfig(process.env);
  console.log(`Paper workspace server on http://${hostname}:${port}`);
  console.log('config' in settings ? `Assistant: ${settings.config.provider}, ${settings.config.model}` : `Assistant off: ${settings.reason}`);
  if (hostname !== '127.0.0.1' && hostname !== 'localhost' && 'config' in settings && !settings.config.accessCode) {
    console.warn('Other devices can reach this server and use its API key. Set ACCESS_CODE to prevent that.');
  }
});
