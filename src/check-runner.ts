import * as dns from 'node:dns/promises';
import * as net from 'node:net';
import * as tls from 'node:tls';
import * as http from 'node:http';
import * as https from 'node:https';
import { spawn } from 'node:child_process';

export interface CheckResult {
  status: 'up' | 'down';
  responseTime?: number;
  statusCode?: number;
  error?: string;
  metadata?: Record<string, unknown>;
  dnsTime?: number;
  tcpTime?: number;
  tlsTime?: number;
  ttfb?: number;
}

interface CheckPayload {
  config: {
    url?: string;
    host?: string;
    hostname?: string;
    port?: number;
    keyword?: string;
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    followRedirect?: boolean;
    expectedStatusCode?: number;
    timeout?: number;
  };
  timeout?: number;
  expectedStatusCode?: number;
  expectedKeyword?: string;
}

async function measureDns(hostname: string): Promise<{ dnsTime: number; addresses: string[] }> {
  const start = performance.now();
  const addresses = await dns.resolve4(hostname);
  const dnsTime = performance.now() - start;
  return { dnsTime, addresses };
}

function httpRequest(
  url: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    followRedirect?: boolean;
    timeout: number;
  },
): Promise<{
  statusCode: number;
  body: string;
  headers: Record<string, string>;
  timings: { dnsTime: number; tcpTime: number; tlsTime: number; ttfb: number; total: number };
}> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const isHttps = parsed.protocol === 'https:';
    const lib = isHttps ? https : http;

    const timings: Record<string, number> = {};
    const start = performance.now();

    const requestOptions: http.RequestOptions = {
      hostname: parsed.hostname,
      port: parsed.port || (isHttps ? 443 : 80),
      path: parsed.pathname + parsed.search,
      method: options.method ?? 'GET',
      headers: {
        ...options.headers,
        'User-Agent': 'CheckThePulse-CommunityWorker/1.0',
      },
      rejectUnauthorized: false,
      timeout: options.timeout,
    };

    const req = lib.request(requestOptions, (res) => {
      timings.ttfb = performance.now() - start;
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const total = performance.now() - start;
        resolve({
          statusCode: res.statusCode ?? 0,
          body: Buffer.concat(chunks).toString('utf-8'),
          headers: res.headers as Record<string, string>,
          timings: {
            dnsTime: timings.dns ?? 0,
            tcpTime: timings.tcp ?? 0,
            tlsTime: timings.tls ?? 0,
            ttfb: timings.ttfb,
            total,
          },
        });
      });
    });

    req.on('socket', (socket) => {
      socket.on('lookup', () => {
        timings.dns = performance.now() - start;
      });
      socket.on('connect', () => {
        timings.tcp = performance.now() - start;
      });
      if (isHttps) {
        socket.on('secureConnect', () => {
          timings.tls = performance.now() - start;
        });
      }
    });

    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Request timeout'));
    });

    req.on('error', reject);

    if (options.body) {
      req.write(options.body);
    }
    req.end();
  });
}

function tcpConnect(
  host: string,
  port: number,
  timeout: number,
): Promise<number> {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const socket = new net.Socket();
    socket.setTimeout(timeout);
    socket.on('connect', () => {
      const duration = performance.now() - start;
      socket.destroy();
      resolve(duration);
    });
    socket.on('timeout', () => {
      socket.destroy();
      reject(new Error('TCP connection timeout'));
    });
    socket.on('error', reject);
    socket.connect(port, host);
  });
}

function pingHost(
  host: string,
  count: number,
  timeout: number,
): Promise<{ latency: number; packetLoss: number }> {
  return new Promise((resolve, reject) => {
    const isWin = process.platform === 'win32';
    const cmd = isWin ? 'ping' : 'ping';
    const args = isWin
      ? ['-n', String(count), '-w', String(timeout), host]
      : ['-c', String(count), '-W', String(Math.ceil(timeout / 1000)), host];

    const proc = spawn(cmd, args, { timeout: timeout + 5000 });
    let stdout = '';
    let stderr = '';

    proc.stdout?.on('data', (data: Buffer) => { stdout += data.toString(); });
    proc.stderr?.on('data', (data: Buffer) => { stderr += data.toString(); });

    proc.on('close', (code) => {
      if (code !== 0 && !stdout.includes('ttl') && !stdout.includes('TTL')) {
        reject(new Error(stderr || `Ping exited with code ${code}`));
        return;
      }

      let latency = 0;
      let packetLoss = 0;

      if (isWin) {
        const lossMatch = stdout.match(/(\d+)%\s* loss/i);
        if (lossMatch) packetLoss = parseFloat(lossMatch[1]);
        const avgMatch = stdout.match(/Average\s*=\s*(\d+)/i);
        if (avgMatch) latency = parseFloat(avgMatch[1]);
      } else {
        const lossMatch = stdout.match(/(\d+)%\s*packet loss/i);
        if (lossMatch) packetLoss = parseFloat(lossMatch[1]);
        const avgMatch = stdout.match(/[=:]\s*([\d.]+)\s*\/\s*[\d.]+\s*\/\s*[\d.]+/);
        if (avgMatch) latency = parseFloat(avgMatch[1]);
      }

      resolve({ latency, packetLoss });
    });

    proc.on('error', reject);
  });
}

function dnsResolve(hostname: string, timeout: number): Promise<number> {
  return new Promise(async (resolve, reject) => {
    try {
      const start = performance.now();
      await dns.resolve4(hostname);
      resolve(performance.now() - start);
    } catch (err) {
      reject(err);
    }
  });
}

async function sslCheck(
  host: string,
  port: number,
  timeout: number,
): Promise<{ valid: boolean; expiresAt: string; daysRemaining: number }> {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const socket = tls.connect(
      { host, port, servername: host, rejectUnauthorized: false },
      () => {
        const cert = socket.getPeerCertificate();
        if (!cert || Object.keys(cert).length === 0) {
          socket.end();
          reject(new Error('No certificate returned'));
          return;
        }
        const expiresAt = new Date(cert.valid_to).toISOString();
        const daysRemaining = Math.floor(
          (new Date(cert.valid_to).getTime() - Date.now()) / (1000 * 60 * 60 * 24),
        );
        socket.end();
        resolve({ valid: daysRemaining > 0, expiresAt, daysRemaining });
      },
    );
    socket.setTimeout(timeout);
    socket.on('timeout', () => {
      socket.destroy();
      reject(new Error('SSL check timeout'));
    });
    socket.on('error', reject);
  });
}

export async function runCheck(
  type: string,
  payload: CheckPayload,
): Promise<CheckResult> {
  const timeout = payload.config.timeout ?? payload.timeout ?? 30000;
  const start = performance.now();

  try {
    switch (type) {
      case 'http': {
        const url = payload.config.url;
        if (!url) throw new Error('URL is required for HTTP check');
        const parsed = new URL(url);
        let dnsTime = 0;
        try {
          const dnsResult = await measureDns(parsed.hostname);
          dnsTime = dnsResult.dnsTime;
        } catch {
          // DNS already timed as part of httpRequest
        }
        const result = await httpRequest(url, {
          method: payload.config.method,
          headers: payload.config.headers,
          body: payload.config.body,
          followRedirect: payload.config.followRedirect,
          timeout,
        });
        const totalTime = performance.now() - start;
        const isExpectedStatus = payload.expectedStatusCode
          ? result.statusCode === payload.expectedStatusCode
          : result.statusCode >= 200 && result.statusCode < 400;
        const expectedKeyword = payload.expectedKeyword;
        const keywordFound = expectedKeyword
          ? result.body.includes(expectedKeyword)
          : true;
        return {
          status: isExpectedStatus && keywordFound ? 'up' : 'down',
          responseTime: totalTime,
          statusCode: result.statusCode,
          dnsTime: result.timings.dnsTime,
          tcpTime: result.timings.tcpTime,
          tlsTime: result.timings.tlsTime,
          ttfb: result.timings.ttfb,
          metadata: { body: result.body.slice(0, 5000), headers: result.headers },
        };
      }

      case 'ping': {
        const host = payload.config.host ?? payload.config.hostname;
        if (!host) throw new Error('Host is required for ping check');
        const pingResult = await pingHost(host, 3, timeout);
        const totalTime = performance.now() - start;
        return {
          status: pingResult.packetLoss < 100 ? 'up' : 'down',
          responseTime: pingResult.latency || totalTime,
          metadata: { packetLoss: pingResult.packetLoss, latency: pingResult.latency },
        };
      }

      case 'tcp': {
        const host = payload.config.host ?? payload.config.hostname;
        const port = payload.config.port;
        if (!host || !port) throw new Error('Host and port are required for TCP check');
        const connectTime = await tcpConnect(host, port, timeout);
        const totalTime = performance.now() - start;
        return {
          status: 'up',
          responseTime: totalTime,
          tcpTime: connectTime,
        };
      }

      case 'dns': {
        const hostname = payload.config.hostname ?? payload.config.host;
        if (!hostname) throw new Error('Hostname is required for DNS check');
        const resolveTime = await dnsResolve(hostname, timeout);
        const totalTime = performance.now() - start;
        return {
          status: 'up',
          responseTime: totalTime,
          dnsTime: resolveTime,
        };
      }

      case 'ssl': {
        const host = payload.config.host ?? payload.config.hostname;
        const port = payload.config.port ?? 443;
        if (!host) throw new Error('Host is required for SSL check');
        const sslResult = await sslCheck(host, port, timeout);
        const totalTime = performance.now() - start;
        return {
          status: sslResult.valid ? 'up' : 'down',
          responseTime: totalTime,
          metadata: {
            sslValid: sslResult.valid,
            sslExpiresAt: sslResult.expiresAt,
            sslDaysRemaining: sslResult.daysRemaining,
          },
        };
      }

      case 'keyword': {
        const url = payload.config.url;
        if (!url) throw new Error('URL is required for keyword check');
        const result = await httpRequest(url, {
          method: payload.config.method,
          headers: payload.config.headers,
          body: payload.config.body,
          timeout,
        });
        const totalTime = performance.now() - start;
        const keyword = payload.expectedKeyword ?? payload.config.keyword;
        const found = keyword ? result.body.includes(keyword) : true;
        return {
          status: found ? 'up' : 'down',
          responseTime: totalTime,
          statusCode: result.statusCode,
          metadata: { keywordFound: found, keyword: keyword ?? null },
        };
      }

      case 'port': {
        const host = payload.config.host ?? payload.config.hostname;
        const port = payload.config.port;
        if (!host || !port) throw new Error('Host and port are required for port check');
        try {
          const connectTime = await tcpConnect(host, port, timeout);
          const totalTime = performance.now() - start;
          return { status: 'up', responseTime: totalTime, tcpTime: connectTime };
        } catch {
          return { status: 'down', error: `Port ${port} unreachable` };
        }
      }

      default:
        return { status: 'down', error: `Unsupported check type: ${type}` };
    }
  } catch (err) {
    const totalTime = performance.now() - start;
    return {
      status: 'down',
      responseTime: totalTime,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
