import axios from 'axios';
import { logger } from './logger.js';
import { getSystemMetrics } from './metrics.js';
import type { WorkerConfig } from './config.js';

const HEARTBEAT_INTERVAL_MS = 15_000;
const MAX_FAILURES = 3;

export function startHeartbeat(
  config: WorkerConfig,
  workerId: string,
): { stop: () => void } {
  let failures = 0;
  let timer: ReturnType<typeof setInterval>;

  async function sendHeartbeat(): Promise<void> {
    try {
      const metrics = await getSystemMetrics();
      await axios.post(
        `${config.apiUrl}/api/community-workers/heartbeat`,
        {
          workerId,
          timestamp: new Date().toISOString(),
          cpuUsage: metrics.cpuUsage,
          ramUsage: metrics.ramUsage,
          ramTotal: metrics.ramTotal,
          diskUsage: metrics.diskUsage,
          diskTotal: metrics.diskTotal,
        },
        {
          headers: { Authorization: `Bearer ${config.token}` },
          timeout: 10000,
        },
      );
      failures = 0;
    } catch (err: unknown) {
      failures++;
      if (axios.isAxiosError(err)) {
        logger.warn(
          { status: err.response?.status, failures },
          'Heartbeat failed',
        );
      } else {
        logger.warn({ err, failures }, 'Heartbeat failed');
      }
      if (failures >= MAX_FAILURES) {
        logger.error(
          { failures },
          'Heartbeat failed 3 times in a row — will keep retrying',
        );
      }
    }
  }

  sendHeartbeat();
  timer = setInterval(sendHeartbeat, HEARTBEAT_INTERVAL_MS);

  return {
    stop: () => clearInterval(timer),
  };
}
