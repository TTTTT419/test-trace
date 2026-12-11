const $ = selector => document.querySelector(selector);
const pending = new Map();
let state, busy = false, dirty = false;
const label = shortcut => shortcut.replaceAll('Alt', 'Alt / ⌥').replaceAll('Meta', '⌘').replaceAll('+', ' + ');
function request(action, shortcut) {
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('扩展未连接')); }, 3000);
    pending.set(id, { resolve, reject, timer });
    window.postMessage({ source: 'test-trace-workbench', id, action, shortcut }, location.origin);
  });
}
window.addEventListener('message', event => {
  if (event.source !== window || event.origin !== location.origin || event.data?.source !== 'test-trace-extension') return;
  const entry = pending.get(event.data.id); if (!entry) return;
  clearTimeout(entry.timer); pending.delete(event.data.id);
  if (event.data.result?.error) entry.reject(new Error(event.data.result.error)); else entry.resolve(event.data.result);
});
function render() {
  $('#extension-status').textContent = state ? `扩展已连接 · ${state.version}` : '扩展未连接';
  $('#show-overlay').disabled = busy || !state?.active;
  $('#shortcut-save').disabled = $('#shortcut-reset').disabled = busy || !state;
  if (state) {
    $('#overlay-shortcut').textContent = label(state.shortcut); $('#shortcut-caption').textContent = '显示 / 收起快捷键';
    if (!dirty) { $('#shortcut-input').value = label(state.shortcut); $('#shortcut-input').dataset.shortcut = state.shortcut; }
    $('#mark-shortcut').textContent = `直接框选截图：${state.markShortcut}。沿用当前记录，框选后填写备注；此快捷键可在浏览器的扩展快捷键页修改。`;
    $('#extension-help').textContent = state.active ? `${state.status === 'paused' ? '已暂停' : '正在采集'}：${state.title}。切回被测网页按快捷键，或点击“显示小窗”跳转并展开。${state.error ? '连接或保存异常：' + state.error : ''}` : '尚未开始采集。请切到被测网页，打开扩展并点击“记录当前标签页”，小窗会自动出现。';
  } else {
    $('#extension-help').textContent = '未检测到已配对扩展。请在 Chrome / Edge 加载扩展并配对，然后刷新此工作台；Orca 内嵌网页不能加载此扩展。';
  }
}
let checking = false;
async function refresh() {
  if (checking || busy) return; checking = true;
  try { state = await request('status'); } catch { state = null; }
  finally { checking = false; render(); }
}
async function operate(action, notice) {
  if (busy) return; busy = true; $('#shortcut-error').hidden = $('#shortcut-notice').hidden = true; render();
  try { state = await action(); dirty = false; $('#shortcut-notice').textContent = notice; $('#shortcut-notice').hidden = false; }
  catch (error) { $('#shortcut-error').textContent = error.message; $('#shortcut-error').hidden = false; }
  finally { busy = false; render(); }
}
$('#shortcut-input').onkeydown = event => {
  if (event.key === 'Tab') return;
  event.preventDefault();
  if (event.key === 'Escape') { dirty = false; render(); return; }
  if (event.repeat || event.isComposing || !/^(Key[A-Z]|Digit[0-9])$/.test(event.code)) return;
  const shortcut = (event.ctrlKey ? 'Ctrl+' : '') + (event.altKey ? 'Alt+' : '') + (event.shiftKey ? 'Shift+' : '') + (event.metaKey ? 'Meta+' : '') + event.code.replace(/^(Key|Digit)/, '');
  dirty = true; $('#shortcut-input').dataset.shortcut = shortcut; $('#shortcut-input').value = label(shortcut);
};
$('#shortcut-form').onsubmit = event => { event.preventDefault(); operate(() => request('set-shortcut', $('#shortcut-input').dataset.shortcut), '快捷键已保存，在被测网页立即生效。'); };
$('#shortcut-reset').onclick = () => operate(() => request('set-shortcut', 'Alt+Shift+L'), '已恢复默认快捷键 Alt / ⌥ + Shift + L。');
$('#show-overlay').onclick = () => operate(() => request('show-overlay'), '已在被测标签页展开小窗。');
$('#extension-connect').onclick = () => { const connection = document.querySelector('.connection'); connection.open = true; connection.scrollIntoView({ behavior: 'instant', block: 'nearest' }); connection.querySelector('summary').focus(); };
refresh(); setInterval(refresh, 5000); window.addEventListener('focus', refresh); document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
