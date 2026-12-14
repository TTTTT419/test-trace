import { createHash } from 'node:crypto';
import { ensure } from './security.js';
import { nearbyEvents, eventDescription, offsetLabel } from '../web/timeline.js';

const md = value => String(value ?? '').replace(/[<>]/g, c => c === '<' ? '&lt;' : '&gt;');
const html = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function handoffDocument(store, sid, issueIds) {
  const s = store.getSession(sid);
  const issues = issueIds?.length ? s.issues.filter(i => issueIds.includes(i.id)) : s.issues;
  ensure(issues.length > 0, '请先保存一条截图或备注');
  ensure(!issueIds?.length || issueIds.every(id => issues.some(i => i.id === id)), '导出包含其他会话的问题');
  const sections = [], lines = [`# ${md(s.session.title)}`, '', '以下为人工记录的现场观察，请结合截图核实原因。未填写的预期和根因不作推断。', ''];
  for (const [index, issue] of issues.entries()) {
    const observations = s.observations.filter(o => issue.observationIds.includes(o.id));
    const url = observations.find(o => o.url)?.url || s.session.site;
    lines.push(`## ${index + 1}. ${md(issue.title)}`, '', `整理时间：${issue.createdAt}`, ...(url ? [`页面：${md(url)}`] : []), '', md(issue.actual), '');
    const optional = [['复现步骤', issue.steps.join('\n')], ['预期结果', issue.expected], ['预期依据', issue.expectedSource], ['验收条件', issue.acceptanceCriteria.join('\n')]];
    let details = '';
    if (observations.length) {
      lines.push('### 现场记录', '', ...observations.map(o => `- ${offsetLabel(o.offsetMs)} · ${md(o.comment)}`), '');
      details += `<h3>现场记录</h3>${observations.map(o => `<p>${offsetLabel(o.offsetMs)} · ${html(o.comment)}</p>`).join('')}`;
    }
    for (const o of observations.filter(o => o.target)) {
      const t = o.target, label = o.intent === 'change' ? '请求修改' : '标注问题';
      const hint = t.sourceHint;
      const source = hint ? ' · 源码线索 ' + [hint.file, hint.line, hint.column].filter(Boolean).join(':') : '';
      const location = `${label} · ${t.tag} · ${t.name} · ${t.selector} · ${t.boundary} · 视口 ${t.viewport.width}×${t.viewport.height} · 滚动 ${t.scroll.x},${t.scroll.y}${source}`;
      lines.push('### 元素定位（现场线索，非源码映射）', '', md(location), '', `框选：${JSON.stringify(t.rect)}`, '');
      details += `<h3>元素定位（现场线索，非源码映射）</h3><p>${html(location)}</p>`;
    }
    const actions = nearbyEvents(s, observations);
    if (actions.length) {
      lines.push('### 附近操作（前后30秒，按时间关联）', '', ...actions.map(e => `- ${offsetLabel(Date.parse(e.occurredAt) - Date.parse(s.session.startedAt))} · ${md(eventDescription(e))} · ${e.id}`), '');
      details += `<h3>附近操作（前后30秒，按时间关联）</h3>${actions.map(e => `<p>${offsetLabel(Date.parse(e.occurredAt) - Date.parse(s.session.startedAt))} · ${html(eventDescription(e))}</p>`).join('')}`;
    }
    for (const [label, value] of optional) if (value) { lines.push(`### ${label}`, '', md(value), ''); details += `<h3>${label}</h3><p>${html(value)}</p>`; }
    let images = '';
    for (const eid of issue.evidenceIds) {
      const e = s.evidence.find(e => e.id === eid); ensure(e, '问题引用了不存在的证据');
      const { bytes } = store.readEvidence(sid, eid);
      const filename = `evidence/${e.id}.${e.path.split('.').at(-1)}`;
      lines.push(e.type === 'image' ? `![现场截图](${filename})` : `[${e.type === 'video' ? '录像' : '语音'}](${filename})`, '');
      if (e.type === 'image') {
        const rects = issue.annotations[eid] || [];
        const notes = observations.filter(o => o.evidenceIds.includes(eid));
        images += `<figure><div class="shot"><img alt="现场截图" src="data:${e.mimeType};base64,${bytes.toString('base64')}"><svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-label="框选标注">${rects.map(r => `<rect x="${r.x * 1000}" y="${r.y * 1000}" width="${r.width * 1000}" height="${r.height * 1000}" fill="none" stroke="#e12c45" stroke-width="3" vector-effect="non-scaling-stroke"/>`).join('')}</svg></div><figcaption>现场截图 · ${offsetLabel(e.offsetMs)}${rects.length ? ` · ${rects.length}处框选` : ''}${notes.map(o => ' · ' + html(o.comment)).join('')}</figcaption></figure>`;
      }
    }
    sections.push(`<article><h2>${index + 1}. ${html(issue.title)}</h2><p class="meta">${html(issue.createdAt)}${url ? ' · ' + html(url) : ''}</p><p>${html(issue.actual)}</p>${images}${details}</article>`);
  }
  const media = s.evidence.filter(e => ['video', 'audio'].includes(e.type));
  if (media.length) lines.push('## 录屏与语音', '', ...media.map(e => `- ${e.type === 'video' ? '录像' : '语音'}：evidence/${e.id}.${e.path.split('.').at(-1)}（${Math.round(e.size / 1024)}KB）`), '', '媒体原文件随问题包导出，单个HTML文档不内嵌录像。');
  return { markdown: lines.join('\n'), html: `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>${html(s.session.title)} · 截图与备注</title><style>body{font:16px/1.7 system-ui,sans-serif;color:#203933;max-width:960px;margin:40px auto;padding:0 24px}h1{font-size:28px}h2{font-size:21px}h3{font-size:16px}article{padding:24px 0;border-top:1px solid #dbe4de}p{white-space:pre-wrap;overflow-wrap:anywhere}.meta,figcaption{font-size:13px;color:#52665d}figure{margin:20px 0}.shot{position:relative;line-height:0}.shot img{width:100%;height:auto}.shot svg{position:absolute;inset:0;width:100%;height:100%}@media print{article{break-inside:avoid}body{margin:0}}</style></head><body><h1>${html(s.session.title)}</h1><p>截图与备注交接 · ${issues.length}条</p><p>以下为人工记录的现场观察，请结合截图核实原因。未填写的预期和根因不作推断。</p>${sections.join('')}${media.length ? `<section><h2>录屏与语音</h2><p>另有${media.length}个媒体文件，请同时发送问题包中的原文件。单个HTML文档仅内嵌截图。</p></section>` : ''}</body></html>` };
}
export function issueMarkdown(issue, session) {
  const evidence = issue.evidenceIds.map(eid => {
    const e = session.evidence.find(item => item.id === eid);
    return `- [${eid}](../evidence/${eid}.${e.path.split('.').at(-1)}) · ${e.mimeType} · 偏移 ${e.offsetMs}ms`;
  }).join('\n');
  return `# ${md(issue.title)}\n\n编号：${issue.id} · 修订：${issue.revision}\n\n确认：${issue.confirmationStatus} · 处理：${issue.workStatus}\n\n## 复现步骤\n\n${issue.steps.map((s, i) => `${i + 1}. ${md(s)}`).join('\n') || '尚未填写'}\n\n## 实际结果\n\n${md(issue.actual)}\n\n## 预期结果与依据\n\n${md(issue.expected) || '待补充'}\n\n依据：${md(issue.expectedSource) || '待补充'}\n\n## 验收条件\n\n${issue.acceptanceCriteria.map(s => `- ${md(s)}`).join('\n') || '待补充'}\n\n## 待核实\n\n${issue.questions.map(s => `- ${md(s)}`).join('\n') || '无已填写事项；根因未核实'}\n\n## 证据\n\n${evidence || '未关联附件'}\n\n圈画坐标保存在 session.json 的 annotations 中；原始截图不被改写。\n`;
}
// 使用标准 ZIP 的不压缩条目，避免为少量本地附件引入归档进程。
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let n = 0; n < 8; n++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export function zipFiles(files) {
  const locals = [], directory = []; let offset = 0;
  for (const [name, value] of files) {
    const filename = Buffer.from(name), bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
    const crc = crc32(bytes), local = Buffer.alloc(30), central = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(bytes.length, 18); local.writeUInt32LE(bytes.length, 22); local.writeUInt16LE(filename.length, 26);
    central.writeUInt32LE(0x02014b50); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x800, 8);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(bytes.length, 20); central.writeUInt32LE(bytes.length, 24); central.writeUInt16LE(filename.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, filename, bytes); directory.push(central, filename); offset += local.length + filename.length + bytes.length;
  }
  const dir = Buffer.concat(directory), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}
export function exportSession(store, sid, issueIds) {
  const session = store.getSession(sid);
  ensure(Array.isArray(issueIds) && issueIds.length > 0, '请至少选择一个问题');
  const ids = new Set(issueIds);
  ensure(issueIds.every(iid => session.issues.some(i => i.id === iid)), '导出包含其他会话的问题');
  session.issues = session.issues.filter(i => ids.has(i.id));
  const observations = new Set(session.issues.flatMap(i => i.observationIds));
  session.observations = session.observations.filter(o => observations.has(o.id));
  const evidenceIds = new Set([...session.issues.flatMap(i => i.evidenceIds), ...session.observations.flatMap(o => o.evidenceIds),
    ...session.issues.flatMap(i => i.history.flatMap(h => h.value.evidenceIds)),
    ...session.evidence.filter(e => ['audio', 'video'].includes(e.type)).map(e => e.id)]);
  session.evidence = session.evidence.filter(e => evidenceIds.has(e.id));
  ensure([...evidenceIds].every(eid => session.evidence.some(e => e.id === eid)), '问题引用了不存在的证据', 409);
  session.aiDrafts = [];
  const files = [];
  for (const e of session.evidence) {
    const { bytes } = store.readEvidence(sid, e.id);
    e.path = `evidence/${e.id}.${e.path.split('.').at(-1)}`;
    e.sha256 = createHash('sha256').update(bytes).digest('hex');
    files.push([e.path, bytes]);
  }
  const tasks = store.listTasks().filter(t => t.sessionId === sid && ids.has(t.issueId));
  session.agentTasks = tasks;
  files.push(['summary.md', `# ${md(session.session.title)}\n\n会话编号：${sid}\n\n${session.synthetic ? '合成示例' : '实际记录'} · ${session.issues.length} 个问题\n\n导出为本地问题包，未向维护平台提交。含本会话的语音和录像。\n\n${session.issues.map(i => `- [${md(i.title)}](issues/${i.id}.md) · ${i.id}`).join('\n')}\n`]);
  for (const issue of session.issues) files.push([`issues/${issue.id}.md`, issueMarkdown(issue, session)]);
  const document = handoffDocument(store, sid, issueIds);
  files.push(['交接文档.html', document.html], ['交接文档.md', document.markdown]);
  files.push(['session.json', JSON.stringify(session, null, 2)]);
  return { bytes: zipFiles(files), files, session };
}
