import * as dns from 'node:dns/promises';
import * as net from 'node:net';
import * as http from 'node:http';
import { logger } from './logger.js';
import type { WorkerConfig } from './config.js';

const HEALTH_PORT = 9123;

export interface ConnectivityStatus {
  reachable: boolean;
  dnsResolved?: boolean;
  dnsRecords?: string[];
  healthEndpoint?: boolean;
  error?: string;
}

export async function validateConnectivity(config: WorkerConfig): Promise<ConnectivityStatus> {
  const status: ConnectivityStatus = { reachable: false };

  try {
    if (config.domain) {
      const records = await dns.resolve4(config.domain);
      status.dnsRecords = records;
      status.dnsResolved = records.length > 0;
      status.reachable = status.dnsResolved;
      logger.info({ domain: config.domain, records }, 'Domain DNS resolution successful');
    } else if (config.publicIp) {
      status.reachable = true;
      logger.info({ publicIp: config.publicIp }, 'Using public IP directly');
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    status.error = message;
    status.reachable = false;
    logger.warn({ err: message }, 'Connectivity validation failed');
  }

  return status;
}

let healthServer: http.Server | null = null;

export function startHealthEndpoint(workerId: string): void {
  healthServer = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', workerId, timestamp: new Date().toISOString() }));
    } else {
      res.writeHead(404);
      res.end();
    }
  });

  healthServer.listen(HEALTH_PORT, '0.0.0.0', () => {
    logger.info({ port: HEALTH_PORT }, 'Health endpoint listening');
  });

  healthServer.on('error', (err) => {
    logger.warn({ err: err.message }, 'Failed to start health endpoint (port may be in use)');
  });
}

export function stopHealthEndpoint(): void {
  if (healthServer) {
    healthServer.close();
    healthServer = null;
    logger.info('Health endpoint stopped');
  }
}
