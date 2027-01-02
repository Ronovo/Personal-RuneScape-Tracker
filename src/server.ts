import os from 'node:os';
import { createApp } from './lib/app.js';
import { mintLanToken } from './lib/auth.js';
import { SettingsError, readSettings } from './lib/settings.js';
import type { Settings } from './lib/settings.js';

// Non-internal IPv4 addresses so a phone on the same LAN can open the app.
function lanUrls(port: number): Array<string> {
  const urls: Array<string> = [];
  for (const addrs of Object.values(os.networkInterfaces())) {
    /* c8 ignore next - every interface networkInterfaces lists has addresses */
    for (const a of addrs || []) {
      if (a.family === 'IPv4' && !a.internal) urls.push(`http://${a.address}:${port}`);
    }
  }
  return urls;
}

function settingsFromEnvironment(): Settings | null {
  try {
    return readSettings(process.env);
  } catch (error) {
    if (!(error instanceof SettingsError)) {
      throw error;
    }
    console.error(`[settings] ${error.message} The server did not start.`);
    return null;
  }
}

async function start(settings: Settings): Promise<void> {
  const { port } = settings;
  const lanToken = settings.posture === 'lan' ? await mintLanToken(settings.jwtSecret) : null;

  // 0.0.0.0 so it's reachable on LAN/phone, not just localhost. Express 5 also
  // calls this on a listen error, which the 'error' handler below reports.
  const server = createApp(settings).listen(port, '0.0.0.0', (err?: Error) => {
    if (err) return;
    console.log(`OSRS Tracker running at http://localhost:${port}`);
    for (const url of lanUrls(port)) {
      console.log(`Phone on LAN: ${url}`);
    }
    if (lanToken !== null) {
      console.log(`\nLAN mode - stable plugin/browser API token:\n  ${lanToken}\n`);
    }
    if (settings.posture === 'guest') {
      console.error('[auth] JWT_SECRET is not set - sync requests are rejected as Unauthorized.');
    }
  });

  // `docker stop` sends SIGTERM; Ctrl-C sends SIGINT. Stop accepting connections
  // and let in-flight writes finish, with a hard 5s backstop.
  for (const sig of ['SIGTERM', 'SIGINT'] as const) {
    process.on(sig, () => {
      console.log(`\n${sig} received - closing server.`);
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 5000).unref();
    });
  }

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${port} is already in use - an old tracker process is probably still running.`);
      console.error('Run "npm run stop" to free the port, then "npm start" again.');
    } else {
      console.error(err);
    }
    process.exit(1);
  });
}

const settings = settingsFromEnvironment();
if (settings === null) {
  process.exit(1);
} else {
  await start(settings);
}
