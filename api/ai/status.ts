import { createApp } from '../../server/app.js';

/** The assistant server as a Vercel function. */
const app = createApp(process.env);
export const config = { maxDuration: 300 };
export const GET = (request: Request) => app.fetch(request);
