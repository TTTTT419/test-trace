globalThis.TracePrivacy = {
  text(value) {
    return String(value || '').slice(0, 500)
      .replace(/Bearer\s+[\w.\-+/=]+/gi, 'Bearer [已脱敏]')
      .replace(/((?:password|secret|token|api[_-]?key|cookie|密码|密钥)\s*[=:：]\s*)[^\s&,;"<>]+/gi, '$1[已脱敏]')
      .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[邮箱已脱敏]')
      .replace(/\b1[3-9]\d{9}\b/g, '[手机号已脱敏]');
  },
  url(value) {
    try {
      const u = new URL(value); u.username = ''; u.password = ''; u.hash = '';
      for (const k of [...u.searchParams.keys()]) u.searchParams.set(k, '[已脱敏]');
      u.pathname = u.pathname.split('/').map(p => p.length > 48 || /@|%40/i.test(p) ? '[已脱敏]' : this.text(p)).join('/');
      return u.href;
    } catch { return ''; }
  }
};
