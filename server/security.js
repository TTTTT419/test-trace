import { timingSafeEqual } from 'node:crypto';

export class AppError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
export const ensure = (condition, message, status = 400) => {
  if (!condition) throw new AppError(message, status);
};
export function sameToken(a, b) {
  return typeof a === 'string' && typeof b === 'string' &&
    Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
export function redactText(value, limit = 12000) {
  return String(value ?? '').slice(0, limit)
    .replace(/Bearer\s+[\w.\-+/=]+/gi, 'Bearer [已脱敏]')
    .replace(/((?:password|passwd|secret|token|api[_-]?key|authorization|cookie|密码|密钥)\s*[=:：]\s*)[^\s&,;"<>]+/gi, '$1[已脱敏]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[邮箱已脱敏]')
    .replace(/\b1[3-9]\d{9}\b/g, '[手机号已脱敏]');
}
export function redactUrl(value) {
  try {
    const u = new URL(value);
    if (!['http:', 'https:'].includes(u.protocol)) return '[受限地址]';
    u.username = ''; u.password = ''; u.hash = '';
    // 查询值全部删除，防止未知业务字段携带凭据。
    for (const key of [...u.searchParams.keys()]) u.searchParams.set(key, '[已脱敏]');
    u.pathname = u.pathname.split('/').map(part => {
      if (part.length > 48 || /@|%40/i.test(part)) return '[已脱敏]';
      return redactText(part);
    }).join('/');
    return u.href;
  } catch { return ''; }
}
export function cleanEvent(input) {
  const types = ['click', 'input', 'navigation', 'error', 'network', 'page', 'marker'];
  ensure(input && types.includes(input.type), '不支持的事件类型');
  const data = input.data || {};
  const clean = {};
  for (const key of ['tag', 'field', 'inputType', 'label', 'message', 'method', 'status', 'durationMs', 'captureStatus']) {
    if (data[key] != null) clean[key] = redactText(data[key], key === 'message' ? 2000 : 200);
  }
  if (data.url) clean.url = redactUrl(data.url);
  if (input.type === 'input') {
    delete clean.label;
    clean.value = '[未采集输入原文]';
  }
  return { type: input.type, data: clean };
}

export function cleanTarget(input) {
  if (input == null) return null;
  ensure(input && typeof input === 'object', '定位信息无效');
  const rect = {};
  for (const key of ['x','y','width','height']) {
    ensure(Number.isFinite(input.rect?.[key]) && input.rect[key] >= 0 && input.rect[key] <= 1, '定位坐标无效'); rect[key] = input.rect[key];
  }
  ensure(rect.width > 0 && rect.height > 0 && rect.x + rect.width <= 1.000001 && rect.y + rect.height <= 1.000001, '定位坐标超出截图');
  const result = { rect };
  const hint = input.sourceHint;
  if (input.boundary === 'dom' && typeof hint?.file === 'string' && hint.file.length <= 240 &&
      /^(?:[\w-]+\/)*[\w-][\w.-]*\.(?:vue|[jt]sx?|svelte|html)$/i.test(hint.file) &&
      !/password|token|secret|cookie|api[_-]?key|\d{9}/i.test(hint.file)) {
    result.sourceHint = { file: hint.file };
    if (Number.isSafeInteger(hint.line) && hint.line > 0 && hint.line < 10000000) {
      result.sourceHint.line = hint.line;
      if (Number.isSafeInteger(hint.column) && hint.column > 0 && hint.column < 100000) result.sourceHint.column = hint.column;
    }
  }
  for (const key of ['tag','role','name','selector','boundary']) result[key] = redactText(input[key], key === 'selector' ? 2000 : 200);
  for (const [key, fields] of [['viewport',['width','height']],['scroll',['x','y']]]) {
    result[key] = {};
    for (const field of fields) { const value=input[key]?.[field]; ensure(Number.isFinite(value) && value >= 0 && value <= 10000000, '定位视口无效'); result[key][field]=value; }
  }
  return result;
}
