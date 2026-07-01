import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';

export interface WorkerConfig {
  token: string;
  apiUrl: string;
  publicIp?: string;
  domain?: string;
  name: string;
  region: string;
}

interface RawConfig {
  token?: string;
  apiUrl?: string;
  publicIp?: string;
  domain?: string;
  name?: string;
  region?: string;
}

function parseArgs(): RawConfig {
  const args = process.argv.slice(2);
  const cfg: RawConfig = {};
  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--token': cfg.token = args[++i]; break;
      case '--api-url': cfg.apiUrl = args[++i]; break;
      case '--public-ip': cfg.publicIp = args[++i]; break;
      case '--domain': cfg.domain = args[++i]; break;
      case '--name': cfg.name = args[++i]; break;
      case '--region': cfg.region = args[++i]; break;
    }
  }
  return cfg;
}

function loadEnv(): RawConfig {
  return {
    token: process.env.CTP_TOKEN,
    apiUrl: process.env.CTP_API_URL,
    publicIp: process.env.CTP_PUBLIC_IP,
    domain: process.env.CTP_DOMAIN,
    name: process.env.CTP_NAME,
    region: process.env.CTP_REGION,
  };
}

function loadFile(): RawConfig {
  const configPath = path.join(os.homedir(), '.ctp-worker', 'config.json');
  try {
    const raw = fs.readFileSync(configPath, 'utf-8');
    return JSON.parse(raw) as RawConfig;
  } catch {
    return {};
  }
}

export function loadConfig(): WorkerConfig {
  const cli = parseArgs();
  const env = loadEnv();
  const file = loadFile();

  const token = cli.token ?? env.token ?? file.token;
  const apiUrl = cli.apiUrl ?? env.apiUrl ?? file.apiUrl ?? 'https://checkthepulse.xyz';
  const publicIp = cli.publicIp ?? env.publicIp ?? file.publicIp;
  const domain = cli.domain ?? env.domain ?? file.domain;
  const name = cli.name ?? env.name ?? file.name ?? os.hostname();
  const region = cli.region ?? env.region ?? file.region ?? 'auto';

  if (!token) {
    console.error('CTP_TOKEN is required. Set it via --token, CTP_TOKEN env var, or ~/.ctp-worker/config.json');
    process.exit(1);
  }

  if (!publicIp && !domain) {
    console.error('Either --public-ip/CTP_PUBLIC_IP or --domain/CTP_DOMAIN is required');
    process.exit(1);
  }

  return { token, apiUrl, publicIp, domain, name, region };
}
