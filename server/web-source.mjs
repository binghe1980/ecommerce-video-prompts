import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import http from 'node:http';
import https from 'node:https';

export function isPublic(address) {
  if (isIP(address) === 4) {
    const [a, b] = address.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && [0, 168].includes(b)) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && [18, 19, 51].includes(b)) || (a === 203 && b === 0));
  }
  if (isIP(address) === 6) return /^[23][0-9a-f]{0,3}:/i.test(address) && !/^2001:(?:db8|0):/i.test(address) && !address.includes('.');
  return false;
}
export async function publicURL(raw, resolver = lookup) {
  const url = new URL(raw);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || (url.port && !['80', '443'].includes(url.port))) throw new Error('仅支持公开HTTP(S)商品页面，不能使用账号信息或非标准端口。');
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(hostname) ? [{ address: hostname, family: isIP(hostname) }] : await resolver(hostname, { all: true });
  if (!addresses.length || addresses.some(x => !isPublic(x.address))) throw new Error('此地址指向本机、私网或保留网络，不能作为公开商品页读取。');
  return { url, address: addresses[0] };
}
export function extractText(html) {
  return html.replace(/<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<!--[^]*?-->/g, ' ').replace(/<[^>]*>/g, '\n').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#(?:x([0-9a-f]+)|(\d+));/gi, (_, hex, decimal) => { const n = parseInt(hex || decimal, hex ? 16 : 10); return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''; }).replace(/[ \t]+/g, ' ').replace(/\n\s*\n/g, '\n').trim().slice(0, 40000);
}
export async function readPublicPage(raw, redirect = 0) {
  if (redirect > 3) throw new Error('页面跳转过多，请粘贴商品介绍正文。');
  const { url, address } = await publicURL(raw);
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const request = transport.get(url, { lookup: (_host, options, callback) => options.all ? callback(null, [address]) : callback(null, address.address, address.family), headers: { 'User-Agent': 'EcommercePromptWorkbench/0.1 (product-reference-reader)', Accept: 'text/html,text/plain' } }, response => {
      const code = response.statusCode || 0;
      if (code >= 300 && code < 400 && response.headers.location) { response.resume(); clearTimeout(timer); readPublicPage(new URL(response.headers.location, url).href, redirect + 1).then(resolve, reject); return; }
      if (code !== 200 || !/text\/(?:html|plain)/i.test(response.headers['content-type'] || '')) { response.resume(); reject(new Error('页面不可读取或不是文字商品资料，请粘贴正文。')); return; }
      const chunks = []; let size = 0;
      response.on('data', chunk => { size += chunk.length; if (size > 1000000) request.destroy(new Error('网页内容过大，请粘贴商品介绍部分。')); else chunks.push(chunk); });
      response.on('end', () => { clearTimeout(timer); const text = extractText(Buffer.concat(chunks).toString('utf8')); if (text.length < 30) reject(new Error('页面正文无法提取，可能需要登录或动态加载。请粘贴商品介绍。')); else resolve({ text, url: url.href }); });
      response.on('error', reject);
    });
    const timer = setTimeout(() => request.destroy(new Error('读取超时，请粘贴商品介绍正文。')), 10000);
    request.on('error', error => { clearTimeout(timer); reject(error); });
  });
}
