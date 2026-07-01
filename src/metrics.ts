import * as os from 'node:os';
import { logger } from './logger.js';

export interface SystemMetrics {
  cpuUsage: number;
  ramUsage: number;
  ramTotal: number;
  ramPercent: number;
  diskUsage: number;
  diskTotal: number;
  diskPercent: number;
}

function getCpuUsage(): number {
  const cpus = os.cpus();
  let totalIdle = 0;
  let totalTick = 0;
  for (const cpu of cpus) {
    for (const type in cpu.times) {
      totalTick += (cpu.times as Record<string, number>)[type] ?? 0;
    }
    totalIdle += cpu.times.idle;
  }
  return totalTick > 0 ? 100 - (totalIdle / totalTick) * 100 : 0;
}

interface PreviousCpuTimes {
  idle: number;
  total: number;
}
let previousCpuTimes: PreviousCpuTimes | null = null;

function getCpuUsagePercent(): number {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    for (const type in cpu.times) {
      total += (cpu.times as Record<string, number>)[type] ?? 0;
    }
    idle += cpu.times.idle;
  }

  if (previousCpuTimes) {
    const idleDelta = idle - previousCpuTimes.idle;
    const totalDelta = total - previousCpuTimes.total;
    previousCpuTimes = { idle, total };
    return totalDelta > 0 ? 100 - (idleDelta / totalDelta) * 100 : 0;
  }

  previousCpuTimes = { idle, total };
  return 0;
}

export async function getSystemMetrics(): Promise<SystemMetrics> {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;

  let diskUsage = 0;
  let diskTotal = 0;
  let diskPercent = 0;

  try {
    const si = await import('systeminformation');
    const fsSize = await si.fsSize();
    const root = fsSize.find((d: { mount: string }) => d.mount === '/') ?? fsSize[0];
    if (root) {
      diskTotal = root.size;
      diskUsage = root.used;
      diskPercent = root.use ?? 0;
    }
  } catch (err) {
    logger.warn({ err }, 'Failed to read disk metrics (permission denied)');
  }

  return {
    cpuUsage: getCpuUsagePercent(),
    ramUsage: usedMem,
    ramTotal: totalMem,
    ramPercent: totalMem > 0 ? (usedMem / totalMem) * 100 : 0,
    diskUsage,
    diskTotal,
    diskPercent,
  };
}
