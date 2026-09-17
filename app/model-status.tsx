import React, { useEffect, useState } from 'react';

export type ModelSelection = { model: string; reasoningEffort: string | null; source: string; inputModalities: string[] };
export function ModelStatus({ selection, running }: { selection?: ModelSelection | null; running: boolean }) {
  const [current, setCurrent] = useState<ModelSelection | null>(null), [message, setMessage] = useState(''), [loading, setLoading] = useState(false);
  async function refresh() {
    setLoading(true);
    try { const r = await fetch('/api/runtime'); const data = await r.json(); setCurrent(data.selection || null); setMessage(data.message || ''); }
    catch { setCurrent(null); setMessage('暂时无法读取模型信息，可刷新重试；生成前还会重新检查。'); }
    finally { setLoading(false); }
  }
  useEffect(() => { void refresh(); }, []);
  const shown = running ? selection : current;
  return <details className="runtime-status"><summary>{running ? '本步生成模型' : 'Codex 任务模型'}：{shown?.model || (loading ? '读取中…' : running ? '正在确认…' : '尚未确认')}{shown?.reasoningEffort ? ` · ${shown.reasoningEffort}` : ''}</summary>
    <p>跟随打开工作台的 Codex 任务已保存的选择，每次开始生成前重新读取；不使用全局默认模型代替。</p>
    <p>切换模型后可以刷新核对。若尚未同步，请在该 Codex 任务发送一条消息保存选择，再刷新。生成中的一批内容保持原模型。</p>
    {message && <p role="status">{message}</p>}
    <button disabled={loading || running} onClick={() => void refresh()}>刷新模型信息</button>
  </details>;
}
