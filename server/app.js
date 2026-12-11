import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './store.js';
import { Sharing } from './sharing.js';
import { AppError, ensure, sameToken } from './security.js';
import { exportSession, handoffDocument } from './export.js';
import { organizeSession, aiConfiguration } from './ai.js';

const webRoot = fileURLToPath(new URL('../web/', import.meta.url));
const contentTypes = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
function json(res, status, value) { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(value)); }
async function body(req) {
  const parts = []; let size = 0;
  for await (const part of req) { size += part.length; ensure(size < 90 * 1024 * 1024, '请求内容超过附件大小限制', 413); parts.push(part); }
  try { return JSON.parse(Buffer.concat(parts).toString() || '{}'); } catch { throw new AppError('请求内容不是有效JSON'); }
}
export function createApplication({ dataDir, aiConfig = aiConfiguration(), shareOptions = {} }) {
  const store = new Store(dataDir);
  const sharing = new Sharing(store, shareOptions);
  const mediaReservations = new Map();
  const server = http.createServer(async (req, res) => {
    res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('cache-control', 'no-store');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const host = req.headers.host || '';
      ensure(/^(127\.0\.0\.1|localhost):\d+$/.test(host), '不允许的服务地址', 403);
      const url = new URL(req.url, `http://${host}`), origin = req.headers.origin;
      const ownOrigin = origin === `http://${host}`;
      const ext = req.headers['x-trace-extension'];
      const extensionOrigin = /^chrome-extension:\/\/[a-p]{32}$/.test(origin || '');
      const allowedOrigin = !origin || ownOrigin || (extensionOrigin && store.state.extensions.includes(origin.slice(19)));
      if (req.method === 'OPTIONS') {
        ensure(ownOrigin || extensionOrigin, '请求来源未获允许', 403);
        res.writeHead(204, { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
          'access-control-allow-headers': 'authorization, content-type, x-trace-client, x-trace-extension, x-trace-bootstrap', 'vary': 'Origin' }); res.end(); return;
      }
      if (allowedOrigin && origin) { res.setHeader('access-control-allow-origin', origin); res.setHeader('vary', 'Origin'); }
      const isApi = url.pathname.startsWith('/api/');
      if (isApi) {
        if (url.pathname === '/api/bootstrap') {
          ensure(req.method === 'GET' && req.headers['x-trace-bootstrap'] === '1' && (!origin || ownOrigin) &&
            !['cross-site', 'same-site'].includes(req.headers['sec-fetch-site']), '请从本地工作台打开配对页面', 403);
          json(res, 200, { token: store.state.token, extensionDirectory: fileURLToPath(new URL('../extension/', import.meta.url)), aiConfigured: Boolean(aiConfig.url && aiConfig.model && aiConfig.key), maintenanceConfigured: false }); return;
        }
        ensure(sameToken(req.headers.authorization?.replace(/^Bearer /, ''), store.state.token), '配对凭证无效，请重新配对', 401);
        if (url.pathname === '/api/pair') {
          ensure(req.method === 'POST' && /^[a-p]{32}$/.test(ext || '') && (!origin || origin === `chrome-extension://${ext}`), '扩展来源无效', 403);
          store.change(state => { if (!state.extensions.includes(ext)) state.extensions.push(ext); return true; });
          if (origin) res.setHeader('access-control-allow-origin', origin);
          json(res, 200, { paired: true }); return;
        }
        ensure(allowedOrigin, '请求来源未配对', 403);
        const client = req.headers['x-trace-client'];
        ensure((client === 'workbench' && (!origin || ownOrigin)) || (client === 'extension' && store.state.extensions.includes(ext) && (!origin || origin === `chrome-extension://${ext}`)) || (client === 'mcp' && !origin), '客户端来源无效', 403);
        const parts = url.pathname.split('/').filter(Boolean), sid = parts[2], iid = parts[4];
        const input = ['POST', 'PATCH'].includes(req.method) ? await body(req) : {};
        let result;
        if (parts[1] === 'sharing') {
          ensure(client === 'workbench', '发送设置与发送操作仅允许本地工作台使用', 403);
          if (parts[2] === 'settings' && req.method === 'GET') result = sharing.settings();
          else if (parts[2] === 'settings' && req.method === 'POST') result = sharing.configure(input);
          else if (parts[2] === 'preview' && req.method === 'POST') result = sharing.preview(input);
          else if (parts[2] === 'send' && req.method === 'POST') result = await sharing.send(input.previewId);
          else if (parts[2] === 'history' && req.method === 'GET') result = sharing.history();
          else throw new AppError('发送接口不存在', 404);
        }
        else if (url.pathname === '/api/sessions' && req.method === 'GET') result = store.listSessions();
        else if (url.pathname === '/api/sessions' && req.method === 'POST') result = store.createSession(input);
        else if (url.pathname === '/api/sessions/delete' && req.method === 'POST') {
          ensure(client === 'workbench', '删除操作仅允许本地工作台使用', 403);
          result = store.deleteSessions(input.sessionIds);
          for (const [key, reservation] of mediaReservations) if (input.sessionIds.includes(reservation.sid)) mediaReservations.delete(key);
        }
        else if (parts[1] === 'sessions' && parts.length === 3 && req.method === 'GET') result = store.getSession(sid);
        else if (parts[1] === 'sessions' && parts.length === 3 && req.method === 'PATCH') result = store.updateSession(sid, input);
        else if (parts[1] === 'sessions' && parts[3] === 'delete' && parts.length === 4 && req.method === 'POST') {
          ensure(client === 'workbench', '删除操作仅允许本地工作台使用', 403);
          result = store.deleteSession(sid);
          for (const [key, reservation] of mediaReservations) if (reservation.sid === sid) mediaReservations.delete(key);
        }
        else if (parts[1] === 'sessions' && parts[3] === 'status' && req.method === 'POST') result = store.setStatus(sid, input.status);
        else if (parts[1] === 'sessions' && parts[3] === 'events' && req.method === 'POST') result = store.appendEvents(sid, input.events);
        else if (parts[1] === 'sessions' && parts[3] === 'mark' && req.method === 'POST') result = store.markIssue(sid, input, true);
        else if (parts[1] === 'sessions' && parts[3] === 'media-start' && req.method === 'POST') {
          store.active(store.session(sid)); ensure(['audio', 'video'].includes(input.type), '媒体类型无效');
          const reservation = crypto.randomUUID(); mediaReservations.set(reservation, { sid, type: input.type }); result = { reservation };
        }
        else if (parts[1] === 'sessions' && parts[3] === 'evidence' && parts.length === 4 && req.method === 'POST') {
          const reservation = mediaReservations.get(input.reservation);
          if (input.reservation) ensure(reservation?.sid === sid && input.mimeType?.startsWith(reservation.type + '/'), '媒体录制凭证无效或服务已重启');
          result = store.addEvidence(sid, input, { allowEnded: Boolean(reservation) });
          if (reservation) mediaReservations.delete(input.reservation);
        }
        else if (parts[1] === 'sessions' && parts[3] === 'evidence' && req.method === 'GET') {
          const { evidence, bytes } = store.readEvidence(sid, iid); res.writeHead(200, { 'content-type': evidence.mimeType }); res.end(bytes); return;
        }
        else if (parts[1] === 'sessions' && parts[3] === 'evidence' && parts[5] === 'delete' && parts.length === 6 && req.method === 'POST') {
          ensure(client === 'workbench', '删除操作仅允许本地工作台使用', 403);
          result = store.deleteEvidence(sid, iid);
        }
        else if (parts[1] === 'sessions' && parts[3] === 'document' && req.method === 'POST') {
          const document = handoffDocument(store, sid, input.issueIds);
          res.writeHead(200, { 'content-type': input.format === 'markdown' ? 'text/markdown; charset=utf-8' : 'text/html; charset=utf-8' });
          res.end(input.format === 'markdown' ? document.markdown : document.html); return;
        }
        else if (parts[1] === 'sessions' && parts[3] === 'issues' && parts.length === 4 && req.method === 'POST') result = store.markIssue(sid, input);
        else if (parts[1] === 'sessions' && parts[3] === 'issues' && parts.length === 5 && req.method === 'PATCH') result = store.updateIssue(sid, iid, input);
        else if (parts[1] === 'sessions' && parts[3] === 'issues' && parts[4] === 'delete' && parts.length === 5 && req.method === 'POST') {
          ensure(client === 'workbench', '删除操作仅允许本地工作台使用', 403);
          result = store.deleteIssues(sid, input.issues);
        }
        else if (parts[1] === 'sessions' && parts[3] === 'issues' && parts[5] === 'delete' && parts.length === 6 && req.method === 'POST') {
          ensure(client === 'workbench', '删除操作仅允许本地工作台使用', 403);
          result = store.deleteIssue(sid, iid, input.revision);
        }
        else if (parts[1] === 'sessions' && parts[3] === 'issues' && parts[5] === 'relate' && req.method === 'POST') result = store.relateIssue(sid, iid, input);
        else if (parts[1] === 'sessions' && parts[3] === 'issues' && parts[5] === 'annotations' && req.method === 'POST') result = store.annotate(sid, iid, input);
        else if (parts[1] === 'sessions' && parts[3] === 'issues' && parts[5] === 'regression' && req.method === 'POST') result = store.regress(sid, iid, input);
        else if (parts[1] === 'sessions' && parts[3] === 'tasks' && req.method === 'POST') result = store.createTasks(sid, input.issueIds);
        else if (parts[1] === 'sessions' && parts[3] === 'organize' && req.method === 'POST') result = await organizeSession(store, sid, aiConfig);
        else if (parts[1] === 'sessions' && parts[3] === 'export' && req.method === 'POST') {
          const { bytes } = exportSession(store, sid, input.issueIds); res.writeHead(200, { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${sid}.zip"` }); res.end(bytes); return;
        }
        else if (url.pathname === '/api/tasks' && req.method === 'GET') result = store.listTasks();
        else if (parts[1] === 'tasks' && parts[3] === 'claim' && req.method === 'POST') result = store.claimTask(sid, input.claimant);
        else if (parts[1] === 'tasks' && parts[3] === 'report' && req.method === 'POST') result = store.reportTask(sid, input);
        else throw new AppError('接口不存在', 404);
        json(res, 200, result); return;
      }
      ensure(req.method === 'GET' && (!origin || ownOrigin), '不允许的页面请求', 403);
      const filename = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
      const target = path.resolve(webRoot, filename);
      ensure(target.startsWith(webRoot) && contentTypes[path.extname(target)] && fs.existsSync(target), '页面不存在', 404);
      res.writeHead(200, { 'content-type': contentTypes[path.extname(target)] }); res.end(fs.readFileSync(target));
    } catch (error) {
      if (!res.headersSent) json(res, error.status || 500, { error: error.status ? error.message : '本地保存或读取失败，请检查磁盘和服务日志；当前操作未确认成功' });
      else res.end();
      if (!error.status) console.error('服务操作失败：', error.message);
    }
  });
  return { server, store, sharing };
}
