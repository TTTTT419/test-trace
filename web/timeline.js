export function offsetLabel(milliseconds) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

export function nearbyEvents(session, observations) {
  const start = Date.parse(session.session.startedAt), found = new Map();
  const actions = session.events.filter(e => e.type !== 'network').sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt));
  for (const observation of observations) {
    const at = start + observation.offsetMs;
    const before = actions.filter(e => Date.parse(e.occurredAt) <= at && Date.parse(e.occurredAt) >= at - 30000).slice(-5);
    const after = actions.filter(e => Date.parse(e.occurredAt) > at && Date.parse(e.occurredAt) <= at + 30000).slice(0, 5);
    for (const event of [...before, ...after]) found.set(event.id, event);
  }
  return [...found.values()].sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt));
}

export function eventDescription(event) {
  const d = event.data || {};
  switch (event.type) {
    case 'click': return `点击${d.label ? '：' + d.label : ' ' + (d.tag || '页面')}`;
    case 'input': return `填写：${d.field || d.tag || '输入框'}（未记录输入原文）`;
    case 'navigation': return `页面跳转：${d.url || ''}`;
    case 'page': return `页面就绪：${d.url || ''}`;
    case 'error': return `页面错误：${d.message || ''}`;
    case 'network': return `请求：${d.method || ''} ${d.status || ''} ${d.url || ''}`;
    default: return event.type;
  }
}
