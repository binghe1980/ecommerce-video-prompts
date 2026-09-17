import React from 'react';
export type Timing = { stage: string; directionId?: string | null; threadStartMs: number | null; turnAckMs: number | null; firstTextMs: number | null; firstTextSource: 'delta' | 'final' | null; outputMs: number | null; totalMs: number | null; inputChars: number; outputChars: number };
const seconds = (v: number | null | undefined) => v == null ? '未取得' : `${(v / 1000).toFixed(1)} 秒`;
export function JobTiming({ metrics, connectMs }: { metrics?: Timing[]; connectMs?: number | null }) {
  if (!metrics?.length) return null;
  return <details className="panel job-timing" aria-label="本次耗时说明"><summary>本次耗时说明（可选）</summary><p>连接准备：{seconds(connectMs)}。多方案可同时生成，下列时间不能直接相加当作总等待。</p>{metrics.map((m, i) => <div key={i}><strong>{m.directionId ? `方案 ${m.directionId}` : '本次请求'} · 总计 {seconds(m.totalMs)}</strong><p>建立会话 {seconds(m.threadStartMs)}；请求确认 {seconds(m.turnAckMs)}；{m.firstTextSource === 'delta' ? `首次正文出现 ${seconds(m.firstTextMs)}，随后输出 ${seconds(m.outputMs)}` : '未取得流式首字时间，不能拆分等待与输出'}。</p></div>)}<small>首次正文前可能包含排队、推理、图片处理和网络等待；这些客户端记录不能单独证明是网速或模型原因。这里只保存耗时与字数，不记录推理内容或账号信息。</small></details>;
}
