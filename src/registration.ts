import axios from 'axios';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { logger } from './logger.js';
import type { WorkerConfig } from './config.js';

interface RegistrationResult {
  workerId: string;
  assignedRegion: string;
}

const WORKER_ID_PATH = path.join(os.homedir(), '.ctp-worker', 'worker-id');

export function loadWorkerId(): string | null {
  try {
    return fs.readFileSync(WORKER_ID_PATH, 'utf-8').trim();
  } catch {
    return null;
  }
}

export function saveWorkerId(id: string): void {
  fs.writeFileSync(WORKER_ID_PATH, id, 'utf-8');
}

export async function registerWorker(config: WorkerConfig): Promise<RegistrationResult> {
  const existingId = loadWorkerId();
  if (existingId) {
    logger.info({ workerId: existingId }, 'Already registered — reusing existing worker ID');
    return { workerId: existingId, assignedRegion: config.region };
  }

  try {
    const response = await axios.post(
      `${config.apiUrl}/api/community-workers/register`,
      {
        token: config.token,
        publicIp: config.publicIp,
        domain: config.domain,
        name: config.name,
        region: config.region,
        hostname: os.hostname(),
      },
      { timeout: 10000 },
    );

    const { workerId, assignedRegion } = response.data as RegistrationResult;
    saveWorkerId(workerId);
    logger.info({ workerId, assignedRegion }, 'Worker registered successfully');
    return { workerId, assignedRegion };
  } catch (err: unknown) {
    if (axios.isAxiosError(err) && err.response?.status === 401) {
      logger.error('Invalid token — generate a new one at checkthepulse.xyz/settings/workers');
      process.exit(1);
    }
    throw err;
  }
}
