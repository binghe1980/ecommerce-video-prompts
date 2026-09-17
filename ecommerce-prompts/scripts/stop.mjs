import { promises as fs } from 'node:fs';
import path from 'node:path';
const position = process.argv.indexOf('--workspace');
const workspace = path.resolve(position >= 0 ? process.argv[position + 1] : process.cwd());
const file = path.join(workspace, '.runtime', 'workbench.pid');
let metadata; try { metadata = JSON.parse(await fs.readFile(file, 'utf8')); } catch { console.log('没有记录中的工作台进程。'); process.exit(0); }
if (!Number.isInteger(metadata.pid) || metadata.pid < 2 || !/^http:\/\/127\.0\.0\.1:\d+$/.test(metadata.url)) throw new Error('启动记录无效，未终止任何进程。');
let health; try { health = await (await fetch(metadata.url + '/health', { signal: AbortSignal.timeout(1000) })).json(); } catch { console.log('工作台已不可访问。为避免终止无关进程，未按旧PID强行结束程序。'); process.exit(0); }
if (health.pid !== metadata.pid || health.name !== 'ecommerce-prompts' || health.instanceId !== metadata.instanceId) throw new Error('进程身份不匹配，未终止任何进程。');
try { process.kill(-metadata.pid, 'SIGTERM'); } catch { process.kill(metadata.pid, 'SIGTERM'); }
for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 200)); try { process.kill(metadata.pid, 0); } catch { console.log('工作台及其任务已停止；项目和原始素材保留。'); process.exit(0); } }
try { process.kill(-metadata.pid, 'SIGKILL'); } catch {}
console.log('工作台进程组已结束；项目文件保留。');
