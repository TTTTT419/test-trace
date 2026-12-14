import { createMediaController } from './media.js';
import { setupScreenshotCapture } from './capture.js';
import { nearbyEvents, eventDescription, offsetLabel } from './timeline.js';
import { setupSharing } from './sharing.js';
import { problemImage } from './problem-image.js';
const $ = selector => document.querySelector(selector);
const node = (tag, className, text) => { const e = document.createElement(tag); if (className) e.className = className; if (text != null) e.textContent = text; return e; };
const clear = selector => { const e = typeof selector === 'string' ? $(selector) : selector; e.replaceChildren(); return e; };
let token, configuration, session, selectedIssue, tab = 'issues', dirty = false, busy = false, historySessions = [];
const selected = new Set(), selectedSessions = new Set(), urls = new Map();
function notice(message, error = false) { $('#notice').hidden = false; $('#notice').textContent = message; $('#notice').classList.toggle('error', error); }
async function request(route, data, method = 'POST') {
  const response = await fetch('/api' + route, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-trace-client': 'workbench' },
    ...(method !== 'GET' ? { body: JSON.stringify(data || {}) } : {}) });
  if (!response.ok) { const body = await response.json(); throw new Error(body.error); }
  return response.headers.get('content-type')?.includes('application/json') ? response.json() : response.blob();
}
async function run(action) {
  if (busy) return; busy = true;
  try { await action(); $('#connection-state').textContent = '本地服务已连接'; }
  catch (error) { notice(error.message || '操作失败，请检查本地服务后重试', true); }
  finally { busy = false; updateButtons(); }
}
function showTab(value) {
  if (dirty && value !== tab) { notice('请先保存当前备注', true); return; }
  tab = value;
  for (const name of ['issues', 'media', 'timeline', 'context', 'tasks']) $(`#${name}-tab`).hidden = value !== name;
  document.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === value)));
  $('.advanced-tabs').open = false;
  const viewName = { media: '录屏与语音', timeline: '时间线', context: '任务与测试清单', tasks: 'Agent 交接' }[value];
  $('#current-view').textContent = viewName ? ' / ' + viewName : '';
  $('#current-view').hidden = !viewName;
  if (value === 'tasks') run(renderTasks);
}
const popovers = () => [...document.querySelectorAll('.capture-settings, .advanced-tabs, .export-options, .detail-menu')];
document.addEventListener('toggle', event => {
  const popover = event.target;
  if (popovers().includes(popover) && popover.open) for (const other of popovers()) if (other !== popover) other.open = false;
}, true);
document.addEventListener('pointerdown', event => {
  for (const popover of popovers()) if (popover.open && !popover.contains(event.target)) popover.open = false;
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
  const open = popovers().find(popover => popover.open && popover.contains(document.activeElement)) || popovers().find(popover => popover.open);
  if (open) { event.preventDefault(); open.open = false; open.querySelector('summary').focus(); }
});
async function loadSessions() {
  const sessions = await request('/sessions', null, 'GET'); const list = clear('#sessions');
  historySessions = sessions;
  for (const sid of selectedSessions) if (!sessions.some(s => s.id === sid)) selectedSessions.delete(sid);
  if (!sessions.length) list.append(node('p', 'quiet', '还没有测试会话'));
  for (const s of sessions) {
    const row = node('div', 'session-row'); row.dataset.sessionId = s.id;
    const check = node('input'); check.type = 'checkbox'; check.checked = selectedSessions.has(s.id); check.setAttribute('aria-label', `选择历史组：${s.title}`);
    check.onchange = () => { check.checked ? selectedSessions.add(s.id) : selectedSessions.delete(s.id); updateButtons(); };
    const b = node('button', 'session-open' + (s.id === session?.session.id ? ' selected' : ''));
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 24 24'); icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = '<path d="M7 3h7l4 4v14H6V3Zm7 0v5h4M9 12h6m-6 4h6"/>';
    b.append(icon, node('span', 'session-name', s.title));
    b.append(node('small', '', `${new Date(s.startedAt).toLocaleDateString('zh-CN')} · ${s.issueCount} 个问题 · ${{ recording: '记录中', paused: '已暂停', ended: '已结束' }[s.status]}`));
    b.onclick = () => run(async () => { if (media.any() && session?.session.id !== s.id) throw new Error('请先停止当前会话的语音与录像，再切换会话'); if (dirty && !confirm('有尚未保存的编辑，仍要切换会话吗？')) return; selected.clear(); selectedIssue = null; dirty = false; await loadSession(s.id); $('#history-dialog').close(); });
    const remove = node('button', 'delete-button', '删除整组'); remove.setAttribute('aria-label', `删除整组：${s.title}`);
    remove.onclick = () => run(async () => {
      requireDeleteReady();
      if (!confirm(`删除“${s.title}”的全部记录、图片、语音和录像？无法恢复。`)) return;
      await deleteSessionGroups([s.id]);
      notice('整组记录已删除。');
    });
    row.append(check, b, remove); list.append(row);
  }
  updateButtons();
  return sessions;
}
async function deleteSessionGroups(ids) {
  await request('/sessions/delete', { sessionIds: ids });
  for (const sid of ids) { releaseEvidenceUrls(sid); selectedSessions.delete(sid); }
  if (ids.includes(session?.session.id)) {
    resetSession();
    const remaining = await loadSessions(); if (remaining.length) await loadSession(remaining[0].id);
  } else await loadSessions();
}
async function loadSession(sid = session?.session.id) {
  if (!sid) return;
  session = await request(`/sessions/${sid}`, null, 'GET');
  for (const iid of [...selected]) if (!session.issues.some(i => i.id === iid)) selected.delete(iid);
  selectedIssue = session.issues.find(i => i.id === selectedIssue?.id) || session.issues[0];
  renderSession(); await loadSessions();
}
function updateButtons() {
  document.querySelectorAll('.delete-button').forEach(button => button.disabled = busy);
  $('#delete-selected').disabled = !selected.size || busy;
  $('#delete-selected-sessions').disabled = !selectedSessions.size || busy;
  $('#history-selection-count').textContent = selectedSessions.size ? `已选 ${selectedSessions.size} 组` : '未选择';
  $('#history-select-all').checked = Boolean(historySessions.length && selectedSessions.size === historySessions.length);
  $('#history-select-all').indeterminate = selectedSessions.size > 0 && selectedSessions.size < historySessions.length;
  for (const id of ['export','export-document','export-markdown']) $('#'+id).disabled = !session?.issues.length || busy;
  $('#handoff').disabled = !selected.size || busy;
  $('#selection-count').textContent = selected.size ? `已选 ${selected.size} 个` : '未选择';
  $('#select-all').checked = Boolean(session?.issues.length && selected.size === session.issues.length);
  $('#select-all').indeterminate = selected.size > 0 && selected.size < (session?.issues.length || 0);
  $('#stop-media').hidden = !media.any(); $('#stop-media').disabled = busy;
  if (!session) return;
  $('#session-stop').disabled = session.status === 'ended' || busy;
  $('#session-pause').disabled = session.status === 'ended' || busy;
  $('#voice').textContent = media.active('audio') ? '停止并保存语音' : '录制语音评论';
  $('#screen').textContent = media.active('video') ? '停止并保存录像' : '开始屏幕录像';
  for (const [selector, type] of [['#voice', 'audio'], ['#screen', 'video']]) $(selector).disabled = busy || (session.status !== 'recording' && !media.active(type));
}
function requireDeleteReady() {
  if (dirty || media.any()) throw new Error('请先保存备注并停止录制，再删除');
}
function releaseEvidenceUrls(sid, eid) {
  for (const [key, url] of urls) if (eid ? key === sid + eid : key.startsWith(sid)) {
    URL.revokeObjectURL(url); urls.delete(key);
  }
}
function resetSession() {
  session = null; selectedIssue = null; selected.clear(); dirty = false; showTab('issues');
  $('#session-view').hidden = true; $('#empty').hidden = false; $('#session-title').textContent = '工作台';
  for (const selector of ['#issue-detail', '#issues', '#timeline', '#media-library', '#tasks', '#drafts']) clear(selector);
  updateButtons();
}
function deleteEvidenceButton(e) {
  const label = { image: '图片', audio: '语音', video: '录像' }[e.type] || '附件';
  const remove = node('button', 'delete-button', `删除${label}`);
  remove.onclick = () => run(async () => {
    requireDeleteReady();
    const count = session.issues.filter(i => i.evidenceIds.includes(e.id)).length;
    const shared = count > 1 ? `该${label}被 ${count} 条记录共用，会从这些记录中一并删除。` : '';
    if (!confirm(`删除这份${label}？${shared}原文件和相关引用会被删除，备注保留，无法恢复。`)) return;
    await request(`/sessions/${session.session.id}/evidence/${e.id}/delete`);
    releaseEvidenceUrls(session.session.id, e.id); await loadSession(); notice(`${label}已删除。`);
  });
  return remove;
}
function renderSession() {
  $('#empty').hidden = true; $('#session-view').hidden = false;
  $('#session-title').textContent = session.session.title; $('#session-site').textContent = session.session.site || '尚未填写被测站点';
  $('#session-time').textContent = new Date(session.session.startedAt).toLocaleString('zh-CN');
  $('#session-status').className = 'status ' + session.status;
  $('#session-status').textContent = { recording: '记录中', paused: '已暂停', ended: '已结束' }[session.status];
  $('#session-pause').textContent = session.status === 'paused' ? '继续记录' : '暂停记录';
  $('#capture-description').textContent = session.status === 'ended' ? '记录已结束' : '网页操作由扩展记录';
  $('#issue-count').textContent = session.issues.length;
  $('#ai-status').textContent = configuration.aiConfigured ? '整理时向已配置的 AI 服务发送必要的脱敏文字证据；不发送截图或录像。草稿需人工确认。' : 'AI 服务尚未配置，当前可人工整理和导出。';
  $('#organize').disabled = !configuration.aiConfigured || !session.issues.length;
  renderIssues(); renderDetail(); renderTimeline(); renderMedia(); renderContext(); renderDrafts(); updateButtons(); showTab(tab);
}
function renderIssues() {
  const scrollLeft = $('#issues').scrollLeft, list = clear('#issues');
  $('.issue-list-pane').hidden = !session.issues.length;
  for (const [index, issue] of session.issues.entries()) {
    const row = node('div', 'issue-row' + (issue.id === selectedIssue?.id ? ' active' : ''));
    const input = node('input'); input.type = 'checkbox'; input.checked = selected.has(issue.id); input.setAttribute('aria-label', `选择问题：${issue.title}`);
    input.onchange = () => { input.checked ? selected.add(issue.id) : selected.delete(issue.id); updateButtons(); };
    const images = issue.evidenceIds.map(id => session.evidence.find(e => e.id === id && e.type === 'image')).filter(Boolean);
    const b = node('button'); b.title = issue.title;
    b.setAttribute('aria-pressed', String(issue.id === selectedIssue?.id));
    b.setAttribute('aria-label', `查看记录 ${index + 1}：${issue.title}`);
    const preview = node('span', 'issue-thumb');
    if (images.length) {
      const img = node('img'); img.alt = ''; preview.append(img);
      evidenceUrl(images[0], session.session.id).then(url => img.src = url).catch(() => preview.classList.add('unavailable'));
    } else preview.append(node('span', 'text-note-preview', '文字备注'));
    b.append(preview, node('strong', '', `${String(index + 1).padStart(2, '0')}  ${issue.title}`));
    b.onclick = () => { if (dirty && !confirm('有尚未保存的编辑，仍要切换问题吗？')) return; selectedIssue = issue; dirty = false; renderIssues(); renderDetail(); };
    row.append(input, b); list.append(row);
  }
  list.scrollLeft = scrollLeft;
}
function addField(form, labelText, key, value, multiline = false) {
  const label = node('label', '', labelText), field = node(multiline ? 'textarea' : 'input');
  field.name = key; field.value = Array.isArray(value) ? value.join('\n') : value || ''; field.maxLength = 12000;
  if (multiline) field.rows = key === 'steps' ? 4 : 3;
  field.oninput = () => { dirty = true; const state = $('.note-save-state'); if (state) state.textContent = '尚未保存'; }; label.append(field); form.append(label); return field;
}
function renderDetail() {
  const panel = clear('#issue-detail'), issue = selectedIssue;
  if (!issue) {
    const empty = node('div', 'record-empty');
    empty.append(node('div', 'empty-crosshair', '＋'), node('h2', '', '暂无截图'), node('p', 'muted', '截图或导入图片开始记录。'));
    const capture = node('button', 'primary', '截图'); capture.onclick = () => $('#take-screenshot').click(); empty.append(capture); panel.append(empty); return;
  }
  const observationsForIssue = session.observations.filter(o => issue.observationIds.includes(o.id));
  const heading = node('div', 'detail-heading');
  heading.append(node('h2', '', `记录 ${String(session.issues.indexOf(issue) + 1).padStart(2, '0')}`), node('p', 'detail-meta', `${observationsForIssue.length ? '现场 ' + offsetLabel(observationsForIssue[0].offsetMs) + ' · ' : ''}${issue.workStatus}`));
  panel.append(heading);
  const quickActions = node('div', 'actions detail-actions'), locate = node('button', '', '在时间线定位'), supplement = node('button', '', '补充截图');
  locate.disabled = !observationsForIssue.length;
  supplement.disabled = session.status !== 'recording'; supplement.title = supplement.disabled ? '当前记录已暂停或结束，无法新增截图' : '向这个问题补充一张截图和备注';
  locate.onclick = () => {
    if (dirty) { notice('请先保存当前备注', true); return; }
    showTab('timeline'); const entry = document.querySelector(`[data-observation-id="${observationsForIssue[0].id}"]`); entry?.scrollIntoView({ block: 'center' }); entry?.focus({ preventScroll: true });
  };
  supplement.onclick = () => { if (dirty) { notice('请先保存当前备注', true); return; } captureController.supplement({ id: issue.id, title: issue.title, sessionId: session.session.id }); };
  const images = issue.evidenceIds.map(id => session.evidence.find(e => e.id === id)).filter(e => e?.type === 'image');
  const extra = node('details', 'detail-menu'), extraBody = node('div', 'menu-popover');
  extra.append(node('summary', '', '更多操作'), extraBody); extraBody.append(supplement, locate);
  if (images.length) { const annotate = node('button', '', '圈画截图'); annotate.onclick = () => run(() => openEvidence(images[0], issue)); quickActions.append(annotate); }
  if (images.length) quickActions.append(copyImageButton(images[0], issue, images.length > 1 ? '复制第1张问题图' : '复制问题图'));
  const repair = node('button', '', '复制修复指令');
  repair.title = '复制后粘贴到被测项目的对话中';
  repair.onclick = async () => {
    if (dirty) { notice('请先保存当前备注', true); return; }
    const instruction = `$test-trace 修复并验证这条留痕 sessionId=${session.session.id} issueId=${issue.id} revision=${issue.revision}`;
    try {
      await navigator.clipboard.writeText(instruction);
      notice('已复制，粘贴到被测项目的对话中。');
    } catch {
      notice('请手动复制选中的指令。');
      const field = node('textarea');
      field.readOnly = true; field.value = instruction; field.setAttribute('aria-label', '手动复制修复指令');
      $('#notice').append(field); field.select();
    }
  };
  quickActions.append(repair);
  const remove = node('button', 'delete-button', '删除记录');
  remove.onclick = () => run(async () => {
    requireDeleteReady();
    if (!confirm('删除这条记录及其独有的图片、语音和录像？其他记录共用的附件会保留。无法恢复。')) return;
    await request(`/sessions/${session.session.id}/issues/${issue.id}/delete`, { revision: issue.revision });
    releaseEvidenceUrls(session.session.id); selected.delete(issue.id); selectedIssue = null;
    await loadSession(); notice('记录已删除。');
  });
  quickActions.append(extra, remove); heading.append(quickActions);
  const form = node('form', 'edit-form');
  const note = addField(form, '备注', 'actual', issue.actual, true); note.rows = 2; note.placeholder = '输入备注';
  note.oninput = () => { dirty = true; $('.note-save-state').textContent = '尚未保存'; };
  const more = node('details', 'optional'); more.hidden = true; more.append(node('summary', '', '详细信息')); form.append(more);
  const showMore = node('button', '', '编辑详细信息'); showMore.onclick = () => { more.hidden = false; more.open = true; more.scrollIntoView({ block: 'nearest' }); extra.open = false; }; extraBody.append(showMore);
  addField(more, '问题标题', 'title', issue.title).required = true;
  addField(more, '复现步骤（每行一步）', 'steps', issue.steps, true);
  addField(more, '预期结果', 'expected', issue.expected, true);
  addField(more, '预期依据', 'expectedSource', issue.expectedSource);
  addField(more, '验收条件（每行一项）', 'acceptanceCriteria', issue.acceptanceCriteria, true);
  addField(more, '待核实事项（每行一项）', 'questions', issue.questions, true);
  const label = node('label', '', '确认状态'), select = node('select'); select.name = 'confirmationStatus';
  for (const status of ['待确认', '已确认缺陷', '非缺陷', '重复']) { const option = node('option', '', status); option.value = status; select.append(option); }
  select.value = issue.confirmationStatus; select.onchange = () => dirty = true; label.append(select); more.append(label);
  const footer = node('div', 'note-footer'), state = node('span', 'note-save-state quiet', '已保存在本机'), save = node('button', 'primary', '保存备注');
  state.setAttribute('role', 'status'); footer.append(state, save); form.insertBefore(footer, more);
  form.onsubmit = event => { event.preventDefault(); run(async () => {
    const patch = Object.fromEntries(new FormData(form)); patch.revision = issue.revision;
    for (const k of ['steps', 'acceptanceCriteria', 'questions']) patch[k] = patch[k].split('\n').map(s => s.trim()).filter(Boolean);
    await request(`/sessions/${session.session.id}/issues/${issue.id}`, patch, 'PATCH'); dirty = false; await loadSession(); notice('问题已保存。');
  }); };
  const content = node('div', 'detail-content' + (issue.evidenceIds.length ? ' has-evidence' : ''));
  const evidence = node('section', 'detail-evidence');
  evidence.append(node('h3', 'sr-only', '关联证据'));
  const grid = node('div', 'evidence-grid'); evidence.append(grid);
  if (issue.evidenceIds.length) content.append(evidence);
  content.append(form); panel.append(content);
  for (const eid of issue.evidenceIds) {
    const e = session.evidence.find(e => e.id === eid); if (!e) continue;
    const card = node('div', 'evidence-card'); card.dataset.evidenceId = e.id; card.append(evidenceTile(e, issue));
    for (const o of observationsForIssue.filter(o => o.evidenceIds.includes(eid))) {
      if (o.comment !== issue.actual) card.append(node('p', 'evidence-comment', o.comment));
      if (o.target) {
        const location = node('details', 'location-details'); location.append(node('summary', '', '元素定位信息'), node('p', 'target-location', `${o.intent === 'change' ? '请求修改' : '标注问题'} · ${o.target.tag} · ${o.target.name} · ${o.target.selector || o.target.boundary}`)); card.append(location);
        const hint = o.target.sourceHint;
        if (hint) location.append(node('p', 'target-location', '源码线索 · ' + [hint.file, hint.line, hint.column].filter(Boolean).join(':')));
      }
    }
    const actions = node('div', 'actions');
    if (e.type === 'image') {
      if (images.length > 1) actions.append(copyImageButton(e, issue, '复制这张问题图'));
      const download = node('button', '', '下载问题图'); download.onclick = () => run(async () => {
        const blob = await buildProblemImage(e, issue), a = node('a'); a.href = URL.createObjectURL(blob); a.download = `问题图-${e.id}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); notice('开始下载图片。');
      });
      if (images.length === 1) extraBody.append(download); else actions.append(download);
    }
    actions.append(deleteEvidenceButton(e)); card.append(actions);
    grid.append(card);
  }
  const attachLabel = node('label', '', '关联本会话的其他证据'), attach = node('select'); attach.append(new Option('选择要关联的证据', ''));
  for (const e of session.evidence.filter(e => !issue.evidenceIds.includes(e.id))) attach.append(new Option(`${e.type} · ${Math.round(e.offsetMs / 1000)}秒 · ${e.id.slice(0, 12)}`, e.id));
  attach.onchange = () => { if (!attach.value) return; run(async () => { if (dirty) throw new Error('请先保存当前编辑'); await request(`/sessions/${session.session.id}/issues/${issue.id}`, { revision: issue.revision, evidenceIds: [...issue.evidenceIds, attach.value] }, 'PATCH'); await loadSession(); }); };
  const advanced = node('details', 'optional'); advanced.hidden = true; advanced.append(node('summary', '', '关联与原始记录')); panel.append(advanced);
  const showOriginal = node('button', '', '关联、拆分与原始记录'); showOriginal.onclick = () => { advanced.hidden = false; advanced.open = true; advanced.scrollIntoView({ block: 'nearest' }); extra.open = false; }; extraBody.append(showOriginal);
  attachLabel.append(attach); advanced.append(attachLabel);
  const observations = node('div', 'observations'); observations.append(node('h3', '', '原始人工观察'));
  for (const o of session.observations.filter(o => issue.observationIds.includes(o.id))) observations.append(node('p', '', `${(o.offsetMs / 1000).toFixed(1)}秒 · ${o.source}\n${o.comment}`));
  advanced.append(observations);
  const actions = node('div', 'secondary-actions');
  const split = node('button', '', '拆为独立问题'); split.onclick = () => run(async () => {
    if (dirty) throw new Error('请先保存当前编辑');
    const copy = await request(`/sessions/${session.session.id}/issues/${issue.id}/relate`, { action: 'split' }); selectedIssue = copy; await loadSession(); notice('已拆分，请分别编辑两条记录。');
  }); actions.append(split);
  const merge = node('select'); merge.setAttribute('aria-label', '合并到哪个问题'); merge.append(new Option('选择重复问题的保留项', ''));
  for (const target of session.issues.filter(i => i.id !== issue.id && !i.duplicateOf)) merge.append(new Option(target.title, target.id));
  const mergeButton = node('button', '', '合并重复'); mergeButton.onclick = () => run(async () => {
    if (dirty) throw new Error('请先保存当前编辑'); if (!merge.value) throw new Error('请选择要保留的问题');
    await request(`/sessions/${session.session.id}/issues/${issue.id}/relate`, { action: 'merge', targetId: merge.value }); await loadSession(); notice('已合并，原始记录保留。');
  }); actions.append(merge, mergeButton); advanced.append(actions);
  if (issue.workStatus === '待回归') {
    const regression = node('form', 'edit-form'); regression.append(node('h3', '', '人工回归'));
    const note = addField(regression, '回归过程与依据', 'note', '', true); note.required = true;
    const result = node('select'); result.name = 'passed'; result.setAttribute('aria-label', '回归结果'); result.append(new Option('回归未通过，返回待处理', 'false'), new Option('回归通过，关闭问题', 'true'));
    const saveRegression = node('button', 'primary', '记录回归结果'); regression.append(result, saveRegression);
    regression.onsubmit = event => { event.preventDefault(); run(async () => { await request(`/sessions/${session.session.id}/issues/${issue.id}/regression`, { passed: result.value === 'true', note: note.value }); dirty = false; await loadSession(); }); };
    panel.append(regression);
  }
}
async function evidenceUrl(e, sid = session.session.id) {
  const key = sid + e.id; if (urls.has(key)) return urls.get(key);
  const blob = await request(`/sessions/${sid}/evidence/${e.id}`, null, 'GET'), url = URL.createObjectURL(blob); urls.set(key, url); return url;
}
function evidenceTile(e, issue = null) {
  const button = node('button', 'evidence-tile'); button.textContent = `${{ image: '截图', audio: '语音', video: '录像' }[e.type]} · ${offsetLabel(e.offsetMs)}`;
  if (e.type === 'image') {
    const preview = node('span', 'evidence-preview'), img = node('img'); img.alt = '证据截图预览'; preview.append(img); button.prepend(preview);
    const rects = issue?.annotations?.[e.id] || [];
    if (rects.length) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', '0 0 1000 1000'); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('aria-hidden', 'true');
      for (const r of rects) {
        const rect = document.createElementNS(svg.namespaceURI, 'rect');
        for (const [key, value] of Object.entries({ x: r.x * 1000, y: r.y * 1000, width: r.width * 1000, height: r.height * 1000, fill: 'none', stroke: '#e12c45', 'stroke-width': 3, 'vector-effect': 'non-scaling-stroke' })) rect.setAttribute(key, value);
        svg.append(rect);
      }
      preview.append(svg);
    }
    evidenceUrl(e).then(url => img.src = url).catch(() => { img.alt = '截图读取失败，请重新查看证据'; });
  }
  button.onclick = () => run(() => openEvidence(e, issue)); return button;
}
async function buildProblemImage(e, issue) {
  if (dirty) throw new Error('请先保存备注，再生成问题图');
  const notes = session.observations.filter(o => issue.observationIds.includes(o.id) && o.evidenceIds.includes(e.id)).map(o => o.comment);
  const comment = [...new Set([issue.actual, ...notes].filter(Boolean))].join('\n');
  return problemImage(await evidenceUrl(e), issue.annotations[e.id] || [], comment, `现场 ${offsetLabel(e.offsetMs)} · ${e.source || '截图证据'}`);
}
function copyImageButton(e, issue, label) {
  const button = node('button', '', label);
  button.onclick = () => run(async () => {
    if (dirty) throw new Error('请先保存备注，再复制问题图');
    if (!navigator.clipboard?.write || !window.ClipboardItem) throw new Error('当前浏览器不支持复制图片，请点击“下载问题图”');
    // 在点击的同一调用中申请剪贴板写入，图片可异步完成解码。
    const blob = buildProblemImage(e, issue); blob.catch(() => {});
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); }
    catch (error) { throw new Error(`复制失败：${error.message}。可点击“下载问题图”保存`); }
    notice('已复制图片，包含标注和备注。');
  });
  return button;
}
async function openEvidence(e, issue) {
  if (dirty) throw new Error('请先保存当前编辑，再查看或圈画证据');
  const url = await evidenceUrl(e), content = clear('#evidence-content');
  $('#evidence-title').textContent = { image: '现场截图', audio: '语音评论', video: '屏幕录像' }[e.type];
  $('#evidence-note').textContent = `${e.id} · 会话偏移 ${(e.offsetMs / 1000).toFixed(1)}秒 · ${e.source} · 原文件${e.size}字节`;
  $('#annotation-tools').hidden = e.type !== 'image' || !issue;
  if (e.type === 'image') {
    const stage = node('div', 'annotation-stage'), image = node('img'); image.alt = '原始现场截图'; image.src = url; stage.append(image); content.append(stage);
    if (issue) {
      await image.decode();
      const canvas = node('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight; stage.append(canvas);
      const ctx = canvas.getContext('2d'); let rects = structuredClone(issue.annotations[e.id] || []), start;
      function draw(extra) { ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.strokeStyle = '#e12c45'; ctx.lineWidth = Math.max(3, canvas.width / 350); for (const r of [...rects, ...(extra ? [extra] : [])]) ctx.strokeRect(r.x * canvas.width, r.y * canvas.height, r.width * canvas.width, r.height * canvas.height); }
      const point = event => { const r = canvas.getBoundingClientRect(); return { x: Math.max(0, Math.min(1, (event.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (event.clientY - r.top) / r.height)) }; };
      const rectangle = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) });
      canvas.onpointerdown = event => { start = point(event); canvas.setPointerCapture(event.pointerId); };
      canvas.onpointermove = event => { if (start) draw(rectangle(start, point(event))); };
      canvas.onpointerup = event => { if (start) { rects.push(rectangle(start, point(event))); start = null; draw(); } };
      $('#add-rectangle').onclick = () => { const r = Object.fromEntries(['x', 'y', 'w', 'h'].map(k => [k, Number($(`#rect-${k}`).value) / 100])); rects.push({ x: r.x, y: r.y, width: Math.min(r.w, 1 - r.x), height: Math.min(r.h, 1 - r.y) }); draw(); };
      $('#clear-annotations').onclick = () => { rects = []; draw(); };
      $('#save-annotations').onclick = () => run(async () => { await request(`/sessions/${session.session.id}/issues/${issue.id}/annotations`, { evidenceId: e.id, rects }); $('#evidence-dialog').close(); await loadSession(); notice('标注已保存。'); }); draw();
    }
  } else { const player = node(e.type); player.controls = true; player.src = url; player.preload = 'metadata'; content.append(player); }
  $('#evidence-dialog').showModal();
}
function renderTimeline() {
  const expanded = new Set([...document.querySelectorAll('#timeline .nearby-actions[open]')].map(e => e.closest('[data-observation-id]').dataset.observationId));
  const timeline = clear('#timeline'), network = clear('#network-timeline'), start = Date.parse(session.session.startedAt);
  const evidenceIds = new Set(session.observations.flatMap(o => o.evidenceIds));
  const entries = [...session.events.filter(e => e.type !== 'network').map(event => ({ offset: Date.parse(event.occurredAt) - start, event })),
    ...session.observations.map(observation => ({ offset: observation.offsetMs, observation })),
    ...session.evidence.filter(e => !evidenceIds.has(e.id)).map(evidence => ({ offset: evidence.offsetMs, evidence }))].sort((a, b) => a.offset - b.offset);
  if (!entries.length) timeline.append(node('p', 'muted', '暂无操作记录。'));
  function actionRow(event) {
    const row = node('li'); row.dataset.eventId = event.id;
    row.append(node('time', '', offsetLabel(Date.parse(event.occurredAt) - start)), node('p', '', eventDescription(event))); return row;
  }
  for (const entry of entries) {
    if (entry.event) { timeline.append(actionRow(entry.event)); continue; }
    const li = node('li', entry.observation ? 'timeline-problem' : ''), info = node('div', 'timeline-content');
    li.append(node('time', '', offsetLabel(entry.offset)), info);
    if (entry.evidence) { info.append(evidenceTile(entry.evidence)); timeline.append(li); continue; }
    const o = entry.observation, issue = session.issues.find(i => i.observationIds.includes(o.id));
    li.dataset.observationId = o.id; li.tabIndex = -1;
    info.append(node('strong', '', issue?.title || '人工观察'), node('p', 'timeline-comment', o.comment));
    if (o.target) info.append(node('p','target-location', `${o.intent === 'change' ? '请求修改' : '标注问题'} · ${o.target.selector || o.target.boundary}`));
    const grid = node('div', 'timeline-evidence');
    for (const eid of o.evidenceIds) { const e = session.evidence.find(e => e.id === eid); if (e) grid.append(evidenceTile(e, issue)); }
    if (grid.childElementCount) info.append(grid);
    const nearby = node('details', 'nearby-actions'); nearby.open = expanded.has(o.id); nearby.append(node('summary', '', '附近操作 · 前后30秒'));
    const actions = nearbyEvents(session, [o]), list = node('ol', 'nearby-list');
    for (const event of actions) list.append(actionRow(event));
    nearby.append(actions.length ? list : node('p', 'quiet', '附近暂无操作记录。')); info.append(nearby);
    if (issue) {
      const view = node('button', 'timeline-view', '查看问题'); view.onclick = () => { if (dirty) { notice('请先保存当前备注', true); return; } selectedIssue = issue; renderIssues(); renderDetail(); showTab('issues'); $('#issue-detail').scrollIntoView({ block: 'start' }); };
      info.append(view);
    }
    timeline.append(li);
  }
  const requests = session.events.filter(e => e.type === 'network'); $('#network-events').hidden = !requests.length;
  for (const event of requests) network.append(actionRow(event));
}
function renderMedia() {
  const list = clear('#media-library'), items = session.evidence.filter(e=>['audio','video'].includes(e.type));
  if(!items.length)list.append(node('p','media-empty','暂无录屏或语音。可从“更多”菜单开始录制。'));
  for(const e of items){
    const row=node('article','media-row');row.dataset.mediaId=e.id;
    row.append(node('h3','',`${e.type==='video'?'屏幕录像':'语音评论'} · ${new Date(e.occurredAt).toLocaleString('zh-CN')}`),node('p','muted',`${(e.size/1024/1024).toFixed(2)} MB · ${session.issues.filter(i=>i.evidenceIds.includes(e.id)).length}条问题引用`));
    const actions=node('div','actions'), play=node('button','','播放'),download=node('a','','下载原文件'),remove=deleteEvidenceButton(e);download.href='#';
    play.onclick=()=>run(()=>openEvidence(e));
    download.onclick=event=>{event.preventDefault();run(async()=>{const a=node('a');a.href=await evidenceUrl(e);a.download=`${e.type==='video'?'录像':'语音'}-${e.id}.${e.path.split('.').at(-1)}`;a.click();});};
    actions.append(play,download,remove);row.append(actions);list.append(row);
  }
}
function renderContext() {
  const form = $('#context-form'); for (const name of ['appVersion', 'repository', 'reproduce', 'testData', 'environment']) form.elements[name].value = session.session[name] || '';
  form.elements.caseTitles.value = session.session.testCases.map(c => c.title).join('\n');
  const list = clear('#test-cases');
  for (const item of session.session.testCases) {
    const row = node('div', 'case-row'), select = node('select'); select.setAttribute('aria-label', `测试结果：${item.title}`);
    for (const status of ['未测', '通过', '失败', '阻塞']) select.append(new Option(status, status)); select.value = item.status;
    select.onchange = () => run(async () => { if (dirty) throw new Error('请先保存当前编辑'); const cases = session.session.testCases.map(c => ({ ...c, status: c.id === item.id ? select.value : c.status })); await request(`/sessions/${session.session.id}`, { testCases: cases }, 'PATCH'); await loadSession(); });
    row.append(node('span', '', item.title), select); list.append(row);
  }
}
async function renderTasks() {
  const list = clear('#tasks'), tasks = (await request('/tasks', null, 'GET')).filter(t => t.sessionId === session.session.id);
  if (!tasks.length) list.append(node('p', 'muted', '暂无任务。勾选已确认的问题后创建任务。'));
  const missing = { repository: '目标仓库', appVersion: '被测版本', reproduce: '复现方式', testData: '测试数据', acceptanceCriteria: '验收条件' };
  for (const t of tasks) {
    const row = node('div', 'task-row'); row.append(node('h3', '', t.issue.title), node('small', '', t.id), node('p', '', `${{ pending: '待领取', claimed: '处理中', reported: '已回传，待人工回归' }[t.status]} · 领取者：${t.claimant || '无'}`));
    if (t.missingContext.length) row.append(node('p', '', '交接缺项：' + t.missingContext.map(k => missing[k]).join('、')));
    if (t.result) row.append(node('p', '', `是否复现：${t.result.reproduced ? '是' : '否'}\n变更：${t.result.summary}\n代码：${t.result.codeReference}\n验证：${t.result.verification}\n剩余：${t.result.remaining || '未报告'}`));
    list.append(row);
  }
}
function renderDrafts() {
  const list = clear('#drafts');
  for (const d of session.aiDrafts.at(-1)?.drafts || []) {
    const section = node('section', 'draft-item'); section.append(node('h3', '', 'AI 草稿 · ' + d.title), node('pre', '', JSON.stringify(d, null, 2)));
    const button = node('button', '', '人工确认后应用到问题'); button.onclick = () => run(async () => {
      if (dirty) throw new Error('请先保存当前人工编辑'); const issue = session.issues.find(i => i.id === d.issueId);
      await request(`/sessions/${session.session.id}/issues/${issue.id}`, { ...d, revision: issue.revision }, 'PATCH'); await loadSession(); notice('已应用所选草稿；原始观察和历史修订保留。');
    }); section.append(button); list.append(section);
  }
}
const media = createMediaController({ request, status: message => { $('#media-status').textContent = message; updateButtons(); },
  transcript: value => { $('#mark-comment').value += value; },
  saved: async (e, sid) => { if (sid === session?.session.id && !dirty) await loadSession(); },
  recovery: (blob, type) => {
    const link = node('a', '', `下载未保存的${type === 'video' ? '录像' : '语音'}原文件`); link.href = URL.createObjectURL(blob); link.download = `未保存媒体-${Date.now()}.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`; $('#media-status').append(' ', link);
  }
});
function showCreate() { $('#history-dialog').close(); $('#create-panel').hidden = false; $('#create-form').elements.title.focus(); }
async function ensureSession() {
  if(dirty)throw new Error('请先保存当前备注');
  if(!session||session.status!=='recording'){
    const s=await request('/sessions',{title:`测试记录 ${new Date().toLocaleString('zh-CN')}`});selected.clear();selectedIssue=null;await loadSession(s.session.id);
  }
  return session.session.id;
}
const captureController = setupScreenshotCapture(async capture=>{
  if(capture.target && (session?.session.id!==capture.target.sessionId || !session.issues.some(i=>i.id===capture.target.id)))throw new Error('补图目标已改变，请回到原问题重试');
  const sid=capture.target?capture.target.sessionId:await ensureSession();
  if(dirty)throw new Error('请先保存当前备注');
  const offsetMs=Math.max(0,capture.capturedAt-Date.parse(session.session.startedAt));
  const e=await request(`/sessions/${sid}/evidence`,{mimeType:capture.mimeType,base64:capture.base64,clientId:capture.clientId+'-image',source:'人工截屏或导入截图',offsetMs});
  const issue=await request(`/sessions/${sid}/issues`,{comment:capture.comment,evidenceIds:[e.id],clientId:capture.clientId,offsetMs,issueId:capture.target?.id});
  if(capture.rects.length)await request(`/sessions/${sid}/issues/${issue.id}/annotations`,{evidenceId:e.id,rects:capture.rects});
  selectedIssue=issue;await loadSession(sid);showTab('issues');notice('已保存。');
});
$('#new-session').onclick = showCreate; $('#empty-create').onclick = showCreate; $('#cancel-create').onclick = () => $('#create-panel').hidden = true;
$('#empty-screenshot').onclick = () => $('#take-screenshot').click();
$('#history-toggle').onclick = () => $('#history-dialog').showModal();
$('#history-close').onclick = () => $('#history-dialog').close();
$('#record-tools-open').onclick = () => { $('.advanced-tabs').open = false; $('#record-tools-dialog').showModal(); };
$('#record-tools-close').onclick = () => $('#record-tools-dialog').close();
$('#create-form').onsubmit = event => { event.preventDefault(); const input=Object.fromEntries(new FormData(event.currentTarget));input.title ||= `测试记录 ${new Date().toLocaleString('zh-CN')}`;run(async () => { if (media.any() || dirty) throw new Error('请先保存当前编辑并停止媒体录制'); const s = await request('/sessions',input); $('#create-panel').hidden = true; selected.clear(); selectedIssue = null; dirty = false; await loadSession(s.session.id); notice('记录已创建。'); }); };
$('#refresh').onclick = () => run(async () => { if (dirty) throw new Error('有未保存编辑，请先保存再刷新'); await loadSessions(); await loadSession(); });
$('#copy-token').onclick = () => run(async () => { await navigator.clipboard.writeText(token); notice('配对码已复制，粘贴到浏览器扩展即可。'); });
$('#copy-extension-path').onclick = () => run(async () => { await navigator.clipboard.writeText(configuration.extensionDirectory); notice('扩展目录已复制。在浏览器扩展管理页加载此目录。'); });
document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => showTab(b.dataset.tab));
$('#mark-form').onsubmit = event => { event.preventDefault(); run(async () => { if (dirty) throw new Error('请先保存当前问题的编辑'); const i = await request(`/sessions/${session.session.id}/issues`, { comment: $('#mark-comment').value, clientId: crypto.randomUUID() }); $('#mark-comment').value = ''; selectedIssue = i; await loadSession(); showTab('issues'); $('#record-tools-dialog').close(); notice('备注已保存。'); }); };
$('#select-all').onchange = event => { selected.clear(); if (event.target.checked) session.issues.forEach(i => selected.add(i.id)); renderIssues(); updateButtons(); };
$('#delete-selected').onclick = () => run(async () => {
  requireDeleteReady(); if (!selected.size) return;
  const issues = session.issues.filter(i => selected.has(i.id)).map(i => ({ id: i.id, revision: i.revision }));
  if (!confirm(`删除所选 ${issues.length} 条记录及其独有附件？其他记录共用的附件会保留。无法恢复。`)) return;
  await request(`/sessions/${session.session.id}/issues/delete`, { issues });
  releaseEvidenceUrls(session.session.id); selected.clear(); await loadSession(); notice(`已删除 ${issues.length} 条记录。`);
});
$('#history-select-all').onchange = event => {
  selectedSessions.clear(); if (event.target.checked) historySessions.forEach(s => selectedSessions.add(s.id));
  document.querySelectorAll('.session-row > input').forEach(input => input.checked = event.target.checked); updateButtons();
};
$('#delete-selected-sessions').onclick = () => run(async () => {
  requireDeleteReady(); if (!selectedSessions.size) return;
  const ids = [...selectedSessions];
  if (!confirm(`删除所选 ${ids.length} 组历史记录及其中全部图片、语音和录像？无法恢复。`)) return;
  await deleteSessionGroups(ids); notice(`已删除 ${ids.length} 组历史记录。`);
});
$('#export').onclick = () => run(async () => {
  $('.export-options').open = false;
  if (dirty) throw new Error('请先保存编辑，确保导出的是当前内容');
  const blob = await request(`/sessions/${session.session.id}/export`, { issueIds: selected.size ? [...selected] : session.issues.map(i=>i.id) });
  const a = node('a'); a.href = URL.createObjectURL(blob); a.download = `${session.session.title.replace(/[\\/:*?"<>|]/g, '_')}-问题包.zip`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); notice('开始下载问题包。');
});
for(const [selector,format,extension] of [['#export-document','html','html'],['#export-markdown','markdown','md']]) $(selector).onclick=()=>run(async()=>{
  $('.export-options').open = false;
  if(dirty)throw new Error('请先保存备注，确保文档包含最新内容');
  const blob=await request(`/sessions/${session.session.id}/document`,{format,issueIds:selected.size?[...selected]:undefined});
  const a=node('a');a.href=URL.createObjectURL(blob);a.download=`${session.session.title.replace(/[\\/:*?"<>|]/g,'_')}-交接文档.${extension}`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);notice(format==='html'?'开始下载文档。':'开始下载 Markdown。原图请另导出问题包。');
});
$('#handoff').onclick = () => run(async () => { if (dirty) throw new Error('请先保存编辑'); await request(`/sessions/${session.session.id}/tasks`, { issueIds: [...selected] }); await renderTasks(); $('#record-tools-dialog').close(); showTab('tasks'); notice('任务已创建，等待 MCP 客户端领取。'); });
$('#organize').onclick = () => run(async () => { if (dirty) throw new Error('请先保存当前编辑'); if (!confirm('将发送本次问题所需的脱敏文字证据至已配置的AI服务，继续吗？')) return; await request(`/sessions/${session.session.id}/organize`); await loadSession(); notice('AI 草稿已生成，请核对后应用。'); });
$('#stop-media').onclick = () => run(() => media.stopAll());
$('#session-pause').onclick = () => run(async () => { if (dirty) throw new Error('请先保存当前编辑'); await media.stopAll(); await request(`/sessions/${session.session.id}/status`, { status: session.status === 'paused' ? 'recording' : 'paused' }); await loadSession(); });
$('#session-stop').onclick = () => run(async () => { if (dirty) throw new Error('请先保存当前编辑'); await media.stopAll(); await request(`/sessions/${session.session.id}/status`, { status: 'ended' }); await loadSession(); notice('记录已结束。已有备注仍可编辑。'); });
for (const [selector, type] of [['#voice', 'audio'], ['#screen', 'video']]) $(selector).onclick = () => run(async () => {
  if (media.active(type)) await media.stop(type); else {
    await ensureSession();
    let transcribe = false;
    if (type === 'audio' && media.supportsSpeech) transcribe = confirm('是否同时使用浏览器语音转写？浏览器可能通过其在线服务处理语音。取消则只保存本机录音。');
    await media.start(type, session.session, transcribe);
  }
});
$('#context-form').oninput = () => dirty = true;
$('#context-form').onsubmit = event => { event.preventDefault(); run(async () => {
  const input = Object.fromEntries(new FormData(event.currentTarget)); input.testCases = input.caseTitles.split('\n').map(s => s.trim()).filter(Boolean).map(title => session.session.testCases.find(c => c.title === title) || { title, status: '未测' }); delete input.caseTitles;
  await request(`/sessions/${session.session.id}`, input, 'PATCH'); dirty = false; await loadSession(); notice('任务上下文与测试清单已保存。');
}); };
$('#close-evidence').onclick = () => { $('#evidence-dialog').close(); clear('#evidence-content'); };
$('#evidence-dialog').addEventListener('close', () => { document.querySelectorAll('#evidence-content video,#evidence-content audio').forEach(m => m.pause()); });
window.addEventListener('beforeunload', event => { if (dirty || media.any()) { event.preventDefault(); event.returnValue = ''; } });
async function initialize() {
  const response = await fetch('/api/bootstrap', { headers: { 'x-trace-bootstrap': '1' } }); if (!response.ok) throw new Error('本地连接初始化失败，请刷新工作台');
  configuration = await response.json(); token = configuration.token; $('#service-url').value = location.origin; $('#pair-token').value = token;
  $('#extension-directory').value = configuration.extensionDirectory || '';
  $('#connection-state').textContent = '本地服务已连接';
  const sessions = await loadSessions(); if (sessions.length) await loadSession(sessions[0].id);
}
initialize().catch(error => notice(error.message, true));
setInterval(() => {
  if (!session || dirty || busy || media.any() || $('#evidence-dialog').open || $('#screenshot-dialog').open || document.activeElement?.matches('input,textarea,select')) return;
  run(() => loadSession()).catch(() => {});
}, 8000);

setupSharing({request, getSelection: () => { if (dirty) throw new Error('请先保存当前编辑，再发送'); return {session,issueIds:selected.size?[...selected]:session?.issues.map(i=>i.id)||[]}; }});
