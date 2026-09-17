import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { resolveDesktopRuntime } from '../dist/server.mjs';
const position = process.argv.indexOf('--workspace');
const workspace = path.resolve(position >= 0 ? process.argv[position + 1] : process.cwd());
if (process.argv.includes('--workspace') && !process.argv[process.argv.indexOf('--workspace') + 1]) throw new Error('请提供工作目录。');
const major = Number(process.versions.node.split('.')[0]); if (major < 22) throw new Error('请使用Node.js 22.12或更新版本。');
const runtime = path.join(workspace, '.runtime'); await fs.mkdir(runtime, { recursive: true, mode: 0o700 });
const metadataPath = path.join(runtime, 'workbench.pid');
async function healthy(metadata) { try { const r = await fetch(metadata.url + '/health', { signal: AbortSignal.timeout(1000) }); const h = await r.json(); return h.name === 'ecommerce-prompts' && h.pid === metadata.pid && h.instanceId === metadata.instanceId && h.status === 'healthy'; } catch { return false; } }
let old; try { old = JSON.parse(await fs.readFile(metadataPath, 'utf8')); } catch {}
if (old && await healthy(old)) {
  if (old.hostThreadId !== (process.env.CODEX_THREAD_ID || null)) throw new Error('此工作台仍关联另一个或旧版 Codex 任务。请先在原任务关闭工作台，再从当前任务打开；商品资料保留，不会悄悄使用另一个任务的模型。');
  console.log(JSON.stringify({ url: old.url, pid: old.pid, reused: true, stop: `node ${path.join(path.dirname(fileURLToPath(import.meta.url)), 'stop.mjs')} --workspace ${workspace}` })); process.exit(0);
}
const runtimeCommand = resolveDesktopRuntime();
const log = await fs.open(path.join(runtime, 'workbench.log'), 'a', 0o600);
const child = spawn(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'serve.mjs'), '--workspace', workspace], { cwd: workspace, env: { ...process.env, ECOMMERCE_DESKTOP_RUNTIME: runtimeCommand }, detached: true, stdio: ['ignore', log.fd, log.fd] });
await log.close(); child.unref();
let success = false;
try {
  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, 200));
    let metadata; try { metadata = JSON.parse(await fs.readFile(metadataPath, 'utf8')); } catch { continue; }
    if (metadata.pid === child.pid && await healthy(metadata)) { success = true; console.log(JSON.stringify({ url: metadata.url, pid: metadata.pid, log: path.join(runtime, 'workbench.log'), stop: `node ${path.join(path.dirname(fileURLToPath(import.meta.url)), 'stop.mjs')} --workspace ${workspace}` })); break; }
  }
} finally { if (!success) { try { process.kill(-child.pid, 'SIGTERM'); } catch {} setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }, 2000); } }
if (!success) throw new Error('工作台启动失败，本次子进程已清理。请检查本机工作目录.runtime/workbench.log；不会重置或修改Codex账号。');
