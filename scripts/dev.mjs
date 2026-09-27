// Starts the local API (in-memory data, local-dev auth) and the Next.js dev server together.
// LOCAL DEVELOPMENT ONLY — see docs/local-development.md.
import { spawn } from 'node:child_process';

const procs = [
  spawn('npm', ['run', 'dev', '--workspace', 'backend'], { stdio: 'inherit' }),
  spawn('npm', ['run', 'dev', '--workspace', 'frontend'], { stdio: 'inherit' }),
];

const stop = () => procs.forEach((p) => p.kill('SIGTERM'));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
procs.forEach((p) => p.on('exit', (code) => code && stop()));
