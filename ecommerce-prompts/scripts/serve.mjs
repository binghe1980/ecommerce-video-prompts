import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWorkbench } from '../dist/server.mjs';
const position = process.argv.indexOf('--workspace');
const workspace = path.resolve(position >= 0 ? process.argv[position + 1] : process.cwd());
const runtime = path.join(workspace, '.runtime'); await fs.mkdir(runtime, { recursive: true, mode: 0o700 });
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const app = await createWorkbench({ dataRoot: path.join(workspace, '.workbench-data'), staticRoot: path.join(root, 'dist', 'web'), runtimeCommand: process.env.ECOMMERCE_DESKTOP_RUNTIME });
await fs.writeFile(path.join(runtime, 'session.json'), JSON.stringify({ session: app.session }), { mode: 0o600 });
await fs.writeFile(path.join(runtime, 'workbench.pid'), JSON.stringify({ pid: process.pid, url: app.url, instanceId: app.instanceId, hostThreadId: process.env.CODEX_THREAD_ID || null }), { mode: 0o600 });
console.log('电商视频提示词工作台已启动，仅监听本机。');
let closing = false;
async function stop() { if (closing) return; closing = true; await app.close(); for (const name of ['workbench.pid', 'session.json']) { try { await fs.unlink(path.join(runtime, name)); } catch {} } process.exit(0); }
process.on('SIGTERM', () => void stop()); process.on('SIGINT', () => void stop());
