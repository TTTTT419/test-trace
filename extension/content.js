(() => {
  if (globalThis.__testTraceContentReady) return;
  globalThis.__testTraceContentReady = true;
  const clean = globalThis.TracePrivacy;
  async function send(message) {
    const result = await chrome.runtime.sendMessage(message);
    if (!result) throw new Error('扩展连接已失效，请刷新网页');
    if (result.error && message.kind !== 'overlay-state') throw new Error(result.error);
    return result;
  }
  const overlay = globalThis.TraceOverlay.create(send);
  let shortcut = 'Alt+Shift+L';
  const update = state => { shortcut = state.overlayShortcut || 'Alt+Shift+L'; overlay.update(state); };
  const ownEvent = event => event.composedPath().includes(overlay.host) || event.composedPath().includes(globalThis.TraceSelection?.host);
  const disconnected = () => { if (!chrome.runtime?.id) overlay.connectionLost(); };
  const refresh = () => send({ kind: 'overlay-state' }).then(update).catch(disconnected);
  refresh();
  setInterval(() => { if (overlay.active()) refresh(); }, 8000);
  document.addEventListener('keydown', event => {
    if (!overlay.active() || !event.isTrusted || event.repeat || event.isComposing || !/^(Key[A-Z]|Digit[0-9])$/.test(event.code)) return;
    const pressed = (event.ctrlKey ? 'Ctrl+' : '') + (event.altKey ? 'Alt+' : '') + (event.shiftKey ? 'Shift+' : '') + (event.metaKey ? 'Meta+' : '') + event.code.replace(/^(Key|Digit)/, '');
    if (pressed !== shortcut && pressed !== 'Alt+Shift+M') return;
    event.preventDefault(); event.stopPropagation();
    if (!chrome.runtime?.id) { overlay.connectionLost(); return; }
    if (pressed === 'Alt+Shift+M') overlay.openMarker(true); else overlay.display();
  }, true);
  // 只转发三种固定动作；后台再次核对已配对的工作台来源，响应不含服务凭据。
  window.addEventListener('message', async event => {
    const request = event.data;
    if (event.source !== window || event.origin !== location.origin || request?.source !== 'test-trace-workbench' || typeof request.id !== 'string' || request.id.length > 100 || !['status', 'set-shortcut', 'show-overlay'].includes(request.action)) return;
    let result;
    try { result = await send({ kind: 'workbench', action: request.action, shortcut: request.shortcut }); }
    catch (error) { result = { error: error.message }; }
    window.postMessage({ source: 'test-trace-extension', id: request.id, result }, location.origin);
  });
  function emit(type, data) {
    send({ kind: 'event', event: { type, data, clientId: crypto.randomUUID(), occurredAt: new Date().toISOString() } }).catch(disconnected);
  }
  document.addEventListener('click', event => {
    if (!chrome.runtime?.id) {
      if (ownEvent(event)) { event.preventDefault(); event.stopImmediatePropagation(); }
      overlay.connectionLost(); return;
    }
    if (ownEvent(event)) return;
    const element = event.target.closest?.('button,a,input,select,textarea,[role="button"]') || event.target;
    emit('click', { tag: element.tagName?.toLowerCase(), label: clean.text(element.getAttribute?.('aria-label') || ''), url: clean.url(location.href) });
  }, true);
  const lastInput = new WeakMap();
  document.addEventListener('input', event => {
    if (ownEvent(event)) return;
    const element = event.target;
    // 输入值从不进入消息或离线缓存；每个字段最多每秒记录一次动作。
    if (Date.now() - (lastInput.get(element) || 0) < 1000) return;
    lastInput.set(element, Date.now());
    emit('input', { tag: element.tagName?.toLowerCase(), inputType: clean.text(element.type || '可编辑文本'),
      field: clean.text(element.getAttribute?.('name') || element.tagName || '字段') });
  }, true);
  window.addEventListener('error', event => emit('error', { message: clean.text(event.message || '资源加载失败'), url: clean.url(location.href) }), true);
  window.addEventListener('unhandledrejection', event => emit('error', { message: clean.text(String(event.reason?.message || '未处理的Promise错误')), url: clean.url(location.href) }));
  document.addEventListener('DOMContentLoaded', () => emit('page', { url: clean.url(location.href), captureStatus: '主文档操作与页面错误可采集；不含跨域框架、控制台日志原文及完整页面文本' }), { once: true });
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message.kind === 'trace-ping') respond({ ready: true });
    if (message.kind === 'trace-state') { update(message.state); respond({ received: true }); }
    if (message.kind === 'overlay-display') { overlay.display(message.visible); respond({ received: true }); }
    if (message.kind === 'quick-mark') { respond({ opened: true }); overlay.openMarker(); }
    if (message.kind === 'quick-capture') { respond({ opened: true }); overlay.openMarker(true); }
    if (message.kind === 'capture-visibility') {
      overlay.captureVisibility(message.hidden).then(() => respond({ ready: true })); return true;
    }
  });
})();
