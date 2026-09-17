import { accessSync, constants, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';

// Never search PATH: a separately installed CLI may be older than the desktop host.
export function desktopCandidates({ platform = process.platform, home = os.homedir(), ancestors } = {}) {
  if (!ancestors) {
    ancestors = [];
    if (platform === 'darwin') {
      let pid = process.ppid;
      for (let i = 0; i < 12 && pid > 1; i++) {
        try {
          const row = execFileSync('/bin/ps', ['-p', String(pid), '-o', 'ppid=', '-o', 'comm='], { encoding: 'utf8', timeout: 1000 }).trim();
          const match = row.match(/^(\d+)\s+(.+)$/); if (!match) break;
          ancestors.push(match[2]); pid = Number(match[1]);
        } catch { break; }
      }
    }
  }
  if (platform !== 'darwin') return [];
  const roots = ancestors.map(p => p.match(/^(.*?\/(?:ChatGPT|Codex)\.app)\/Contents\//)?.[1]).filter(Boolean);
  return [...new Set([...roots, ...['/Applications', path.join(home, 'Applications')].flatMap(dir => ['ChatGPT.app', 'Codex.app'].map(app => path.join(dir, app)))])].map(root => path.join(root, 'Contents/Resources/codex'));
}

export function resolveDesktopRuntime(options = {}, usable = file => { try { accessSync(file, constants.X_OK); return realpathSync(file); } catch { return null; } }) {
  for (const candidate of desktopCandidates(options)) { const command = usable(candidate); if (command) return command; }
  throw new Error('未找到可用的 Codex 桌面运行时。请从已更新的 Codex 桌面端重新打开插件；无需另外安装 CLI。');
}

export async function readDesktopSelection(client, threadId, fixedSelection) {
  let selected = fixedSelection;
  if (!selected) {
    if (!threadId || !/^[a-zA-Z0-9_-]{1,128}$/.test(threadId)) throw new Error('工作台尚未关联 Codex 任务。请在要使用的 Codex 任务中重新打开插件。');
    let thread;
    try { ({ thread } = await client.request('thread/read', { threadId, includeTurns: false })); }
    catch { throw new Error('未能读取关联任务的模型选择。请回到打开插件的 Codex 任务确认模型，再重试；不会改用默认模型。'); }
    selected = { model: thread?.model, modelProvider: thread?.modelProvider, reasoningEffort: thread?.reasoningEffort };
  }
  if (typeof selected.model !== 'string' || !/^[a-zA-Z0-9._:/-]{1,160}$/.test(selected.model) || !selected.modelProvider) throw new Error('Codex 尚未提供此任务已保存的模型选择。请在该任务确认模型并发送一条消息后重试；不会改用默认模型。');
  if (selected.modelProvider !== 'openai') throw new Error('此工作台使用 Codex 桌面账号能力；当前任务不是 OpenAI 账号模型，未擅自切换服务。');
  const models = []; let cursor;
  const seen = new Set();
  do {
    const result = await client.request('model/list', { limit: 100, includeHidden: true, ...(cursor ? { cursor } : {}) });
    models.push(...(result.data || [])); cursor = result.nextCursor;
    if (cursor && seen.has(cursor)) throw new Error('Codex 模型目录返回异常，请更新桌面端后重试。');
    seen.add(cursor);
  } while (cursor && seen.size < 20);
  const model = models.find(m => m.model === selected.model);
  if (!model) throw new Error(`当前桌面运行时未提供 ${selected.model}。请在 Codex 确认此模型可用或更新桌面端，再重试；不会自动换模型。`);
  const effort = selected.reasoningEffort ?? model.defaultReasoningEffort;
  if (effort && !model.supportedReasoningEfforts?.some(e => e.reasoningEffort === effort)) throw new Error(`当前模型不支持任务保存的推理设置 ${effort}。请在 Codex 重新选择该模型支持的档位后重试。`);
  // Official App Server Models contract: older catalogs omit this field; default to text+image.
  // https://learn.chatgpt.com/docs/app-server#models
  const inputModalities = model.inputModalities || ['text', 'image'];
  if (!inputModalities.includes('text')) throw new Error('当前模型不支持本插件所需的文字输入，请在 Codex 选择文字模型。');
  return { model: selected.model, modelProvider: selected.modelProvider, reasoningEffort: effort || null, inputModalities, source: 'desktop-thread' };
}
