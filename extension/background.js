import './privacy.js';
const defaultOverlayShortcut = 'Alt+Shift+L';
let chain = Promise.resolve();
const serial = fn => { const next = chain.then(fn); chain = next.catch(() => {}); return next; };
const saved = async () => (await chrome.storage.local.get('trace')).trace || { baseUrl: 'http://127.0.0.1:4317', token: '', pending: [], status: 'idle' };
function pageState(state, tabId) {
  return { active: tabId === state.tabId && ['recording', 'paused'].includes(state.status),
    sessionId: state.sessionId, title: state.title || '当前测试会话', status: state.status,
    error: state.error || '', pendingCount: state.pending?.length || 0, lastSavedAt: state.lastSavedAt,
    overlayShortcut: state.overlayShortcut || defaultOverlayShortcut };
}
async function ensureContent(tabId) {
  try { if ((await chrome.tabs.sendMessage(tabId, { kind: 'trace-ping' }, { frameId: 0 }))?.ready) return; } catch {}
  // 扩展安装前已打开的网页不会自动注入内容脚本；开始采集时补齐，避免空有记录状态却没有小窗。
  await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ['privacy.js', 'selection.js', 'overlay.js', 'content.js'] });
}
async function workbenchState(state) {
  let tab;
  if (state.tabId != null) { try { tab = await chrome.tabs.get(state.tabId); } catch {} }
  const commands = await chrome.commands.getAll();
  return { connected: true, version: chrome.runtime.getManifest().version, shortcut: state.overlayShortcut || defaultOverlayShortcut,
    markShortcut: commands.find(command => command.name === 'mark-issue')?.shortcut || '未设置',
    active: Boolean(tab && ['recording', 'paused'].includes(state.status)), status: state.status,
    title: state.title || '', error: state.error || '' };
}
async function save(state) {
  await chrome.storage.local.set({ trace: state });
  if (state.tabId != null) chrome.tabs.sendMessage(state.tabId, { kind: 'trace-state', state: pageState(state, state.tabId) }, { frameId: 0 }).catch(() => {});
}
async function badge(error, status) {
  await chrome.action.setBadgeText({ text: error ? '!' : status === 'recording' ? '录' : status === 'paused' ? '停' : '' });
  await chrome.action.setBadgeBackgroundColor({ color: error ? '#b42d39' : '#14796b' });
}
async function api(state, route, data, method = 'POST') {
  const response = await fetch(state.baseUrl + '/api' + route, { method, signal: AbortSignal.timeout(7000),
    headers: { authorization: `Bearer ${state.token}`, 'content-type': 'application/json', 'x-trace-client': 'extension', 'x-trace-extension': chrome.runtime.id },
    ...(method !== 'GET' ? { body: JSON.stringify(data || {}) } : {}) });
  const body = await response.json(); if (!response.ok) throw new Error(body.error || `保存失败（${response.status}）`); return body;
}
async function flush(state) {
  if (!state.sessionId || !state.pending.length) return;
  while (state.pending.length) {
    const events = state.pending.slice(0, 100);
    await api(state, `/sessions/${state.sessionId}/events`, { events });
    state.pending.splice(0, events.length); await save(state);
  }
  state.error = ''; state.lastSavedAt = new Date().toISOString(); await save(state); await badge('', state.status);
}
async function queueEvent(state, event) {
  if (state.pending.length >= 500) throw new Error('离线缓存已满，当前动作未保存；请恢复本地服务并重试连接');
  state.pending.push(event); await save(state); await flush(state);
}
async function recordError(error) {
  const state = await saved(); state.error = error.message || '本地服务断连，请检查工作台'; await save(state); await badge(state.error, state.status);
}
async function beginMarker(state, region, target) {
  if (state.status !== 'recording') throw new Error('请先开始或继续记录');
  const tab = await chrome.tabs.get(state.tabId);
  if (!tab.active) throw new Error('请切回正在记录的标签页再标记，避免截错页面');
  await flush(state);
  const marker = { sessionId: state.sessionId, clientId: crypto.randomUUID(), offsetMs: Date.now() - Date.parse(state.startedAt), evidenceIds: [], target: target || null, url: TracePrivacy.url(tab.url) };
  try {
    await chrome.tabs.sendMessage(state.tabId, { kind: 'capture-visibility', hidden: true }, { frameId: 0 });
    let dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    if (region) {
      if (!['x', 'y', 'width', 'height', 'viewportWidth', 'viewportHeight'].every(k => Number.isFinite(region[k])) || region.x < 0 || region.y < 0 || region.width < 8 || region.height < 8 || region.x + region.width > region.viewportWidth || region.y + region.height > region.viewportHeight) throw new Error('框选区域无效，请重新框选');
      const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
      try {
        const sx = bitmap.width / region.viewportWidth, sy = bitmap.height / region.viewportHeight;
        const canvas = new OffscreenCanvas(Math.round(region.width*sx), Math.round(region.height*sy));
        canvas.getContext('2d').drawImage(bitmap,region.x*sx,region.y*sy,region.width*sx,region.height*sy,0,0,canvas.width,canvas.height);
        const bytes = new Uint8Array(await (await canvas.convertToBlob({type:'image/png'})).arrayBuffer());
        let binary = ''; for (let i=0;i<bytes.length;i+=8192) binary += String.fromCharCode(...bytes.subarray(i,i+8192));
        dataUrl = 'data:image/png;base64,'+btoa(binary);
      } finally { bitmap.close(); }
    }
    const e = await api(state, `/sessions/${state.sessionId}/evidence`, { clientId: marker.clientId, mimeType: 'image/png', base64: dataUrl.split(',')[1], offsetMs: marker.offsetMs, source: '扩展问题标记截图' });
    marker.evidenceIds.push(e.id);
  } catch (error) { marker.warning = '截图未保存：' + error.message; }
  finally { await chrome.tabs.sendMessage(state.tabId, { kind: 'capture-visibility', hidden: false }, { frameId: 0 }).catch(() => {}); }
  return marker;
}
async function synchronize(state) {
  if (state.sessionId && state.status !== 'ended') {
    try {
      const session = await api(state, `/sessions/${state.sessionId}`, null, 'GET');
      state.status = session.status; state.title = session.session.title;
      if (!state.pending.length) state.error = '';
      await save(state); await badge(state.error, state.status);
    } catch (error) { await recordError(error); }
  }
  return saved();
}
async function control(state, action) {
  await flush(state);
  if (action === 'retry') {
    const current = await synchronize(state);
    if (current.error) throw new Error(current.error);
    return { saved: true, state: pageState(current, state.tabId) };
  }
  const status = { pause: 'paused', resume: 'recording', stop: 'ended' }[action];
  await api(state, `/sessions/${state.sessionId}/status`, { status }); state.status = status; state.error = '';
  await save(state); await badge('', status); return { status };
}
async function handle(message, sender) {
  const state = await saved();
  if (message.kind === 'workbench') {
    if (sender.frameId !== 0 || !sender.tab || !state.token || new URL(sender.url).origin !== state.baseUrl) throw new Error('仅已配对的本地工作台可设置小窗');
    if (message.action === 'status') return workbenchState(await synchronize(state));
    if (message.action === 'set-shortcut') {
      const shortcut = message.shortcut;
      if (typeof shortcut !== 'string' || !/^(Ctrl\+)?(Alt\+)?(Shift\+)?(Meta\+)?[A-Z0-9]$/.test(shortcut) ||
        !(shortcut.includes('Alt+') || ((shortcut.includes('Ctrl+') || shortcut.includes('Meta+')) && shortcut.includes('Shift+')))) throw new Error('请使用 Alt/⌥ 加字母或数字，或 Ctrl/⌘ + Shift 加字母或数字');
      if (shortcut === 'Alt+Shift+M') throw new Error('此组合键已用于标记问题，请换一个小窗快捷键');
      state.overlayShortcut = shortcut; await save(state); return workbenchState(state);
    }
    if (message.action === 'show-overlay') {
      const current = await synchronize(state);
      if (!(await workbenchState(current)).active) throw new Error('尚未开始采集，请先在被测网页打开扩展并记录当前标签页');
      await ensureContent(current.tabId); await chrome.tabs.update(current.tabId, { active: true });
      await chrome.tabs.sendMessage(current.tabId, { kind: 'trace-state', state: pageState(current, current.tabId) }, { frameId: 0 });
      await chrome.tabs.sendMessage(current.tabId, { kind: 'overlay-display', visible: true }, { frameId: 0 });
      return workbenchState(current);
    }
    throw new Error('工作台小窗操作无效');
  }
  if (message.kind === 'overlay-state') {
    if (sender.frameId !== 0 || sender.tab?.id !== state.tabId) return { active: false };
    return pageState(await synchronize(state), sender.tab.id);
  }
  if (['overlay-mark', 'overlay-control'].includes(message.kind)) {
    if (sender.frameId !== 0 || sender.tab?.id !== state.tabId) throw new Error('小窗不属于当前记录的标签页');
    if (message.kind === 'overlay-mark') return { marker: await beginMarker(state, message.region, message.target) };
    if (!['pause', 'resume', 'stop', 'retry'].includes(message.action)) throw new Error('小窗操作无效');
    return control(state, message.action);
  }
  if (message.kind === 'event') {
    if (sender.tab?.id !== state.tabId || sender.frameId !== 0 || state.status !== 'recording') return { ignored: true };
    const event = message.event;
    if (!['click', 'input', 'page', 'error'].includes(event?.type)) throw new Error('事件类型无效');
    await queueEvent(state, event); return { saved: true };
  }
  if (message.kind === 'finish-mark') {
    if (sender.frameId !== 0 || sender.tab?.id !== state.tabId || message.marker?.sessionId !== state.sessionId) throw new Error('标记已不属于当前记录会话');
    const issue = await api(state, `/sessions/${state.sessionId}/mark`, { ...message.marker, issueId: message.issueId, comment: message.comment, intent: message.intent });
    state.error = ''; state.lastSavedAt = new Date().toISOString(); await save(state); await badge('', state.status);
    return { issue };
  }
  // 页面脚本不能访问配对、服务地址和会话控制操作。
  if (sender.tab && sender.url !== chrome.runtime.getURL('popup.html')) throw new Error('网页不能控制采集会话');
  if (message.kind === 'state') return synchronize(state);
  if (message.kind === 'pair') {
    const u = new URL(message.baseUrl); if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(u.hostname) || u.username || u.password) throw new Error('仅可连接本机HTTP服务');
    state.baseUrl = u.origin; state.token = message.token.trim();
    await api(state, '/pair'); state.error = ''; await save(state); return { paired: true };
  }
  if (message.kind === 'start') {
    if (state.sessionId && state.status !== 'ended' && state.status !== 'idle') throw new Error('请先结束当前会话');
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !/^https?:/.test(tab.url || '') || tab.url.startsWith(state.baseUrl) || /\/\/chromewebstore.google.com\//.test(tab.url)) throw new Error('当前页面受限或是工作台，请切到普通被测网页');
    await ensureContent(tab.id);
    const session = message.sessionId ? await api(state, `/sessions/${message.sessionId}`, null, 'GET') : await api(state, '/sessions', { title: message.title?.trim() || tab.title || '截图与备注', site: tab.url, environment: navigator.userAgent });
    if (session.status !== 'recording') throw new Error('所选会话未在记录中，请先在工作台继续记录');
    state.sessionId = session.session.id; state.title = session.session.title; state.startedAt = session.session.startedAt; state.tabId = tab.id; state.status = 'recording'; state.pending = []; state.error = '';
    await save(state); await badge('', state.status);
    await queueEvent(state, { clientId: crypto.randomUUID(), type: 'navigation', occurredAt: new Date().toISOString(), data: { url: TracePrivacy.url(tab.url), captureStatus: '所选标签页主文档；操作/错误/请求元数据，不含console.log及跨域框架' } });
    return { sessionId: state.sessionId };
  }
  if (message.kind === 'retry') return control(state, 'retry');
  if (message.kind === 'sessions') return { sessions: await api(state, '/sessions', null, 'GET') };
  if (['pause', 'resume', 'stop'].includes(message.kind)) {
    return control(state, message.kind);
  }
  if (message.kind === 'mark') {
    const marker = message.marker || await beginMarker(state);
    if (!message.comment) return { marker };
    const issue = await api(state, `/sessions/${state.sessionId}/mark`, { ...marker, comment: message.comment }); return { issue, warning: marker.warning };
  }
  throw new Error('未知操作');
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  serial(() => handle(message, sender)).then(respond).catch(async error => {
    if (message.kind !== 'workbench') await recordError(error);
    respond({ error: error.message });
  }); return true;
});
chrome.webNavigation.onCommitted.addListener(details => {
  if (details.frameId !== 0) return;
  serial(async () => {
    const state = await saved();
    if (details.tabId !== state.tabId || state.status !== 'recording') return;
    if (!/^https?:/.test(details.url)) throw new Error('导航到了受限页面，无法继续采集该页面');
    await queueEvent(state, { clientId: crypto.randomUUID(), type: 'navigation', occurredAt: new Date().toISOString(), data: { url: TracePrivacy.url(details.url) } });
  }).catch(recordError);
});
chrome.webRequest.onCompleted.addListener(details => {
  serial(async () => {
    const state = await saved(); if (state.tabId !== details.tabId || state.status !== 'recording') return;
    await queueEvent(state, { clientId: crypto.randomUUID(), type: 'network', occurredAt: new Date().toISOString(), data: { url: TracePrivacy.url(details.url), method: details.method, status: details.statusCode } });
  }).catch(recordError);
}, { urls: ['http://*/*', 'https://*/*'] });
chrome.tabs.onRemoved.addListener(tabId => {
  serial(async () => { const state = await saved(); if (state.tabId === tabId && state.status !== 'ended') throw new Error('被测标签页已关闭，请在扩展中重连并结束会话'); }).catch(recordError);
});
chrome.commands.onCommand.addListener(command => {
  if (command !== 'mark-issue') return;
  serial(async () => {
    const state = await saved();
    if (state.status !== 'recording') throw new Error('请先开始或继续记录');
    await ensureContent(state.tabId);
    await chrome.tabs.sendMessage(state.tabId, { kind: 'quick-capture' }, { frameId: 0 });
  }).catch(recordError);
});
chrome.alarms.create('retry-pending', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(() => serial(async () => { const state = await saved(); if (state.status === 'recording') await flush(state); }).catch(recordError));
