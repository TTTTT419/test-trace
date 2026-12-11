const $ = selector => document.querySelector(selector);
let state;
async function send(message) {
  const result = await chrome.runtime.sendMessage(message);
  if (result?.error && message.kind !== 'state') throw new Error(result.error);
  return result;
}
async function render() {
  state = await send({ kind: 'state' });
  $('#base-url').value = state.baseUrl; $('#token').value = state.token;
  $('#pairing').open = !state.token;
  if (state.token && !['recording', 'paused'].includes(state.status)) {
    try {
      const result = await send({ kind: 'sessions' });
      const value = $('#existing-session').value; $('#existing-session').replaceChildren(new Option('新建测试会话', ''));
      for (const s of result.sessions.filter(s => s.status === 'recording')) $('#existing-session').append(new Option(s.title, s.id));
      $('#existing-session').value = value;
    } catch {}
  }
  $('#workbench').href = state.baseUrl;
  const active = state.sessionId && ['recording', 'paused'].includes(state.status);
  $('#start-form').hidden = active; $('#controls').hidden = !active;
  $('#status').textContent = `${{ idle: '尚未开始', recording: '正在记录', paused: '已暂停', ended: '会话已结束' }[state.status] || '尚未开始'}${state.pending?.length ? ` · ${state.pending.length} 条待保存` : ''}`;
  $('#error').textContent = state.error || '';
  $('#scope').textContent = `记录范围：标签页 ${state.tabId} · ${state.sessionId || ''}`;
  $('#pause').textContent = state.status === 'paused' ? '继续记录' : '暂停记录';
}
async function run(action) {
  $('#error').textContent = '';
  document.querySelectorAll('button').forEach(b => b.disabled = true);
  try { await action(); await render(); } catch (error) { $('#error').textContent = error.message; }
  finally { document.querySelectorAll('button').forEach(b => b.disabled = false); }
}
$('#pair-form').onsubmit = event => { event.preventDefault(); run(() => send({ kind: 'pair', baseUrl: $('#base-url').value, token: $('#token').value })); };
$('#existing-session').onchange = () => { $('#title').disabled = Boolean($('#existing-session').value); };
$('#start-form').onsubmit = event => { event.preventDefault(); run(() => send({ kind: 'start', title: $('#title').value, sessionId: $('#existing-session').value })); };
$('#pause').onclick = () => run(() => send({ kind: state.status === 'paused' ? 'resume' : 'pause' }));
$('#stop').onclick = () => run(() => send({ kind: 'stop' }));
$('#retry').onclick = () => run(() => send({ kind: 'retry' }));
$('#mark-form').onsubmit = event => {
  event.preventDefault(); run(async () => { const result = await send({ kind: 'mark', comment: $('#comment').value }); $('#comment').value = ''; if (result.warning) throw new Error(`问题已保存；${result.warning}`); });
};
render().catch(error => $('#error').textContent = error.message);
