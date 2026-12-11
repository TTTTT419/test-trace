import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
let failed = false, count = 0;
for (const dir of ['server', 'web', 'extension', 'mcp', 'tests', 'scripts']) {
  if (!fs.existsSync(dir)) continue;
  for (const name of fs.readdirSync(dir).filter(n => n.endsWith('.js'))) {
    count++;
    const result = spawnSync(process.execPath, ['--check', `${dir}/${name}`], { encoding: 'utf8' });
    if (result.status !== 0) { console.error(result.stderr); failed = true; }
  }
}
if (fs.existsSync('extension/manifest.json')) JSON.parse(fs.readFileSync('extension/manifest.json'));
console.log(`已检查 ${count} 个 JavaScript 文件的语法及扩展清单。`);
process.exitCode = failed ? 1 : 0;
