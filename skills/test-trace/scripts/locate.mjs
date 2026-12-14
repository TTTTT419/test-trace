import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// 只在用户选定的项目中匹配字面量。网页给的路径只参与比较，不能决定读哪个文件。
const ignored = new Set(['node_modules', 'vendor', 'dist', 'build', 'coverage', 'out', 'target', 'test-results', 'playwright-report']);
function* sources(dir) {
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (item.name.startsWith('.') || item.isSymbolicLink() || ignored.has(item.name)) continue;
    const file = path.join(dir, item.name);
    if (item.isDirectory()) yield* sources(file);
    else if (item.isFile() && /\.(vue|[jt]sx?|svelte|html)$/i.test(file) &&
        !/\.(min|test|spec|d)\.[jt]sx?$/i.test(file) && fs.statSync(file).size <= 1024 * 1024) yield file;
  }
}

export function locate(root, target) {
  if (!target || (target.boundary && target.boundary !== 'dom')) return [];
  const { selector = '', sourceHint: hint, name = '' } = target;
  const id = /^#([\w-]{1,100})$/.exec(selector)?.[1];
  const testId = /^\[data-testid="([\w.:-]{1,100})"\]$/.exec(selector)?.[1];
  const label = typeof name === 'string' && name.length >= 2 && name.length <= 160 && !/脱敏|未采集/.test(name) ? name : '';
  if (!id && !testId && !label && !hint?.file) return [];
  const exact = [], names = [], hints = [];
  for (const file of sources(root)) {
    const relative = path.relative(root, file).split(path.sep).join('/');
    const sameFile = relative === hint?.file;
    if (!sameFile && !id && !testId && !label) continue;
    const source = fs.readFileSync(file, 'utf8');
    if (!sameFile && !(id && source.includes(id)) && !(testId && source.includes(testId)) && !(label && source.includes(label))) continue;
    const lines = source.split('\n');
    if (sameFile && Number.isInteger(hint.line) && hint.line > 0 && hint.line <= lines.length) {
      hints.push({ file: relative, line: hint.line, reason: '页面标记，需复核' });
    }
    for (const [index, line] of lines.entries()) {
      const hit = { file: relative, line: index + 1 };
      const attrs = line.matchAll(/(?:^|[\s<])(id|data-testid)\s*=\s*[{]?\s*(["'])([^"'\n]{1,100})\2/g);
      if ([...attrs].some(([, key, , value]) => value === (key === 'id' ? id : testId))) {
        exact.push({ ...hit, reason: id ? '元素 ID' : '测试属性' });
      } else if (label && line.includes(label)) {
        names.push({ ...hit, reason: '元素名称' });
      }
    }
  }
  const byFile = (a, b) => Number(b.file === hint?.file) - Number(a.file === hint?.file) || a.file.localeCompare(b.file) || a.line - b.line;
  return (exact.length ? exact.sort(byFile) : [...hints, ...names.sort(byFile)])
    .filter((item, i, all) => all.findIndex(x => x.file === item.file && x.line === item.line) === i).slice(0, 10);
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const target = JSON.parse(fs.readFileSync(0, 'utf8'));
  console.log(JSON.stringify(locate(process.cwd(), target), null, 2));
}
