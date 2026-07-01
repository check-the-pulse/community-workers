import axios from 'axios';
import { logger } from './logger.js';
import { runCheck } from './check-runner.js';
import type { WorkerConfig } from './config.js';

const POLL_INTERVAL_MS = 5_000;
const MAX_JOBS = 10;

interface Job {
  id: string;
  type: string;
  payload: Record<string, unknown>;
}

interface CheckResult {
  status: 'up' | 'down';
  responseTime?: number;
  statusCode?: number;
  error?: string;
  dnsTime?: number;
  tcpTime?: number;
  tlsTime?: number;
  ttfb?: number;
  metadata?: Record<string, unknown>;
}

export function startJobPoller(
  config: WorkerConfig,
  workerId: string,
): { stop: () => void } {
  let timer: ReturnType<typeof setInterval>;
  let isPolling = false;

  async function poll(): Promise<void> {
    if (isPolling) return;
    isPolling = true;

    try {
      const response = await axios.get(
        `${config.apiUrl}/api/community-workers/jobs`,
        {
          headers: { Authorization: `Bearer ${config.token}` },
          timeout: 10000,
        },
      );

      const jobs: Job[] = response.data.jobs ?? response.data ?? [];
      if (jobs.length === 0) {
        isPolling = false;
        return;
      }

      logger.info({ count: jobs.length }, 'Jobs received');

      for (const job of jobs.slice(0, MAX_JOBS)) {
        try {
          const result = await runCheck(job.type, job.payload as any);
          logger.info({ jobId: job.id, type: job.type, status: result.status }, 'Job completed');

          await axios.post(
            `${config.apiUrl}/api/community-workers/results`,
            {
              jobId: job.id,
              workerId,
              ...result,
            },
            {
              headers: { Authorization: `Bearer ${config.token}` },
              timeout: 15000,
            },
          );
        } catch (err: unknown) {
          if (axios.isAxiosError(err) && err.response?.status === 429) {
            logger.warn('Rate limited — backing off');
            await new Promise((r) => setTimeout(r, 2000));
          } else {
            logger.error({ jobId: job.id, err }, 'Failed to process job');
            try {
              await axios.post(
                `${config.apiUrl}/api/community-workers/results`,
                {
                  jobId: job.id,
                  workerId,
                  status: 'down',
                  error: err instanceof Error ? err.message : String(err),
                },
                {
                  headers: { Authorization: `Bearer ${config.token}` },
                  timeout: 10000,
                },
              );
            } catch {
              logger.error({ jobId: job.id }, 'Failed to submit error result');
            }
          }
        }
      }
    } catch (err: unknown) {
      if (axios.isAxiosError(err) && err.response?.status === 429) {
        logger.warn('Rate limited on poll — backing off');
        await new Promise((r) => setTimeout(r, 3000));
      } else {
        logger.warn({ err }, 'Job poll failed');
      }
    } finally {
      isPolling = false;
    }
  }

  timer = setInterval(poll, POLL_INTERVAL_MS);
  poll();

  return {
    stop: () => clearInterval(timer),
  };
}
