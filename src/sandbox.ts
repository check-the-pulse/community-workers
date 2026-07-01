import { logger } from './logger.js';

export interface SandboxResult {
  stdout: string;
  error?: string;
}

export async function runInSandbox(script: string, context?: Record<string, unknown>): Promise<SandboxResult> {
  try {
    const vm2 = await import('vm2');
    const { VM } = vm2;

    const vm = new VM({
      timeout: 5000,
      sandbox: {
        console: {
          log: (...args: unknown[]) => {
            sandboxResult.stdout += args.map((a) =>
              typeof a === 'object' ? JSON.stringify(a, null, 2) : String(a),
            ).join(' ') + '\n';
          },
        },
        Date,
        Math,
        JSON,
        parseInt,
        parseFloat,
        ...(context ?? {}),
      },
      eval: false,
      wasm: false,
      fixAsync: false,
    });

    const sandboxResult: SandboxResult = { stdout: '' };

    const wrappedScript = `
      (function() {
        ${script}
      })();
    `;

    await vm.run(wrappedScript);
    return sandboxResult;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.warn({ err: message }, 'Sandbox execution failed (trying fallback)');
    return runFallback(script, context);
  }
}

async function runFallback(script: string, context?: Record<string, unknown>): Promise<SandboxResult> {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const execFileAsync = promisify(execFile);

  const envVars = context
    ? Object.entries(context).map(([k, v]) => `${k}=${JSON.stringify(v)}`)
    : [];

  const scriptPath = process.platform === 'win32' ? process.env.COMSPEC ?? 'cmd.exe' : '/bin/sh';
  const scriptArg = process.platform === 'win32' ? '/c' : '-c';

  try {
    const result = await execFileAsync(scriptPath, [scriptArg, script], {
      timeout: 10000,
      maxBuffer: 128 * 1024,
      env: {
        ...process.env,
        ...Object.fromEntries(envVars.map((e) => e.split('=') as [string, string])),
      },
    });
    return { stdout: result.stdout };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return { stdout: '', error: message };
  }
}

export async function runSandboxedScript(
  script: string,
  context?: Record<string, unknown>,
): Promise<SandboxResult> {
  return runInSandbox(script, context);
}
