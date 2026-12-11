import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApplication } from './app.js';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const dataDir = path.resolve(process.env.TRACE_DATA_DIR || path.join(projectRoot, '.ai_outputs/runtime'));
fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const lockPath = path.join(dataDir, 'server.lock');
try {
  if (fs.existsSync(lockPath)) {
    const pid = Number(fs.readFileSync(lockPath, 'utf8'));
    let alive = true;
    try { process.kill(pid, 0); } catch (error) { if (error.code === 'ESRCH') alive = false; }
    if (alive) throw new Error('同一数据目录已有服务运行，请使用已有服务或选择其他 TRACE_DATA_DIR');
    fs.unlinkSync(lockPath);
  }
  fs.writeFileSync(lockPath, String(process.pid), { flag: 'wx', mode: 0o600 });
  const cleanup = () => { if (fs.existsSync(lockPath) && fs.readFileSync(lockPath, 'utf8') === String(process.pid)) fs.unlinkSync(lockPath); };
  process.on('exit', cleanup);
  const { server, store } = createApplication({ dataDir });
  server.once('error', error => { console.error('启动失败：', error.message); process.exitCode = 1; cleanup(); });
  server.listen(Number(process.env.TRACE_PORT || 4317), '127.0.0.1', () => {
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    fs.writeFileSync(path.join(dataDir, 'connection.json'), JSON.stringify({ baseUrl, token: store.state.token }), { mode: 0o600 });
    console.log(`测试留痕已启动：${baseUrl}\n数据目录：${dataDir}\n扩展配对码请在工作台“连接扩展”中查看。`);
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));
} catch (error) { console.error('启动失败：', error.message); process.exitCode = 1; }
