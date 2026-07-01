#!/usr/bin/env node
import 'dotenv/config';
import { loadConfig } from './config.js';
import { registerWorker } from './registration.js';
import { startHeartbeat } from './heartbeat.js';
import { startJobPoller } from './job-poller.js';
import { startHealthEndpoint, stopHealthEndpoint, validateConnectivity } from './tunnel.js';
import { logger } from './logger.js';

async function main(): Promise<void> {
  logger.info('CheckThePulse Community Worker starting');

  const config = loadConfig();

  logger.info(
    { name: config.name, region: config.region, apiUrl: config.apiUrl },
    'Configuration loaded',
  );

  const workerId = (await registerWorker(config)).workerId;
  logger.info({ workerId }, 'Worker registered');

  const connectivity = await validateConnectivity(config);
  if (!connectivity.reachable) {
    logger.warn({ error: connectivity.error }, 'Connectivity validation failed');
  }

  startHealthEndpoint(workerId);

  const heartbeat = startHeartbeat(config, workerId);
  const jobPoller = startJobPoller(config, workerId);

  logger.info({ workerId, pid: process.pid }, 'Worker is ready');

  function shutdown(signal: string): void {
    logger.info({ signal }, 'Shutting down gracefully');
    heartbeat.stop();
    jobPoller.stop();
    stopHealthEndpoint();
    process.exit(0);
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('uncaughtException', (err) => {
    logger.error({ err: err.message, stack: err.stack }, 'Uncaught exception');
    process.exit(1);
  });
  process.on('unhandledRejection', (reason) => {
    logger.error({ reason }, 'Unhandled rejection');
  });
}

main().catch((err) => {
  logger.error({ err: err instanceof Error ? err.message : String(err) }, 'Fatal error');
  process.exit(1);
});
