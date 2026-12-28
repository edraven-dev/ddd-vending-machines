import { execFileSync, spawnSync } from 'node:child_process';

// Nothing listens there, so the app can't take events and jobs from the queues of a developer, nor use their collector
const unreachable = {
  RABBITMQ_URL: 'amqp://127.0.0.1:2',
  REDIS_HOST: '127.0.0.1',
  REDIS_PORT: '2',
  OTEL_EXPORTER_OTLP_ENDPOINT: '',
};

export const buildApp = () => {
  execFileSync('pnpm', ['exec', 'tsdown', '--logLevel', 'error'], { stdio: 'inherit' });
};

/** Builds the app of the current package, runs it until it ends, and returns its exit code and its log entries. */
export const runApp = (env: Record<string, string>) => {
  buildApp();
  const { error, status, stdout } = spawnSync(process.execPath, ['dist/main.mjs'], {
    env: { ...process.env, ...unreachable, ...env },
    stdio: ['ignore', 'pipe', 'inherit'],
    encoding: 'utf8',
    timeout: 20_000,
    killSignal: 'SIGKILL',
  });
  if (error) {
    throw new Error(`The app did not stop. It logged:\n${stdout}`, { cause: error });
  }
  const lines = stdout.trim().split('\n');
  return { exitCode: status, entries: lines.map((line) => JSON.parse(line)) };
};
