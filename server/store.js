import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { ensure, redactText, redactUrl, cleanEvent, cleanTarget } from './security.js';
import { nearbyEvents } from '../web/timeline.js';

const id = prefix => `${prefix}-${randomUUID()}`;
const now = () => new Date().toISOString();
const clone = value => structuredClone(value);
const array = value => { ensure(Array.isArray(value), '需要数组'); return value; };
const text = (value, max = 12000) => redactText(value, max);
const strings = value => array(value).slice(0, 200).map(x => text(x));
const CONFIRMATIONS = ['待确认', '已确认缺陷', '非缺陷', '重复'];
const MIME = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/mp4': 'm4a', 'video/webm': 'webm', 'video/mp4': 'mp4' };
const visitIssue = (issue, fn) => { fn(issue); for (const h of issue.history || []) visitIssue(h.value, fn); };

export class Store {
  constructor(directory) {
    this.directory = path.resolve(directory);
    fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    this.file = path.join(this.directory, 'store.json');
    this.state = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : {
      schemaVersion: 1, token: randomBytes(32).toString('hex'), extensions: [], sessions: {}, tasks: {}
    };
    ensure(this.state.schemaVersion === 1 && this.state.sessions && this.state.tasks, '存储格式不受支持，保留原文件', 500);
    // 删除在文件暂存与元数据保存之间中断时，按已持久化的引用恢复或完成清理。
    const evidenceRoot = path.join(this.directory, 'evidence');
    if (fs.existsSync(evidenceRoot)) {
      ensure(fs.realpathSync(evidenceRoot).startsWith(fs.realpathSync(this.directory) + path.sep), '证据目录越界');
      for (const entry of fs.readdirSync(evidenceRoot, { withFileTypes: true }).filter(e => e.isDirectory())) {
        const directory = path.join(evidenceRoot, entry.name), s = this.state.sessions[entry.name];
        for (const name of fs.readdirSync(directory).filter(n => n.endsWith('.deleting'))) {
          const pending = path.join(directory, name), target = pending.slice(0, -9);
          if (s?.evidence.some(e => path.join(this.directory, e.path) === target) && !fs.existsSync(target)) fs.renameSync(pending, target);
          else fs.unlinkSync(pending);
        }
      }
    }
    this.persist(this.state);
  }
  persist(state) {
    const tmp = `${this.file}.${randomUUID()}.tmp`;
    try {
      const fd = fs.openSync(tmp, 'wx', 0o600);
      try { fs.writeFileSync(fd, JSON.stringify(state)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, this.file);
    } finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
  }
  change(fn) {
    const next = clone(this.state);
    const result = fn(next);
    this.persist(next);
    this.state = next;
    return clone(result);
  }
  session(sid, state = this.state) {
    const s = state.sessions[sid]; ensure(s, '测试会话不存在', 404); return s;
  }
  active(s) { ensure(s.status === 'recording', s.status === 'ended' ? '会话已结束，拒绝新采集记录' : '会话已暂停，拒绝新采集记录', 409); }
  listSessions() {
    return Object.values(this.state.sessions).map(s => ({ ...s.session, status: s.status, issueCount: s.issues.length, eventCount: s.events.length })).reverse();
  }
  getSession(sid) { return clone(this.session(sid)); }
  createSession(input = {}) {
    ensure(text(input.title, 200).trim(), '请填写测试任务名称');
    return this.change(state => {
      const sid = id('S');
      const s = { schemaVersion: 1, synthetic: input.synthetic === true, session: {
        id: sid, title: text(input.title, 200), site: redactUrl(input.site), startedAt: now(), endedAt: null,
        appVersion: text(input.appVersion, 200), repository: text(input.repository, 2000),
        reproduce: text(input.reproduce), testData: text(input.testData), environment: text(input.environment, 2000), testCases: []
      }, status: 'recording', events: [], observations: [], evidence: [], issues: [], aiDrafts: [] };
      state.sessions[sid] = s; return s;
    });
  }
  updateSession(sid, patch) {
    return this.change(state => {
      const s = this.session(sid, state);
      for (const key of ['title', 'appVersion', 'repository', 'reproduce', 'testData', 'environment']) {
        if (patch[key] != null) s.session[key] = text(patch[key]);
      }
      if (patch.testCases != null) s.session.testCases = array(patch.testCases).slice(0, 200).map(t => {
        ensure(['未测', '通过', '失败', '阻塞'].includes(t.status), '测试清单状态无效');
        return { id: text(t.id || id('C'), 100), title: text(t.title, 1000), status: t.status };
      });
      return s;
    });
  }
  setStatus(sid, status) {
    ensure(['recording', 'paused', 'ended'].includes(status), '会话状态无效');
    return this.change(state => {
      const s = this.session(sid, state);
      ensure(s.status !== 'ended' || status === 'ended', '已结束的会话不能继续记录', 409);
      s.status = status;
      if (status === 'ended') s.session.endedAt ||= now();
      return s;
    });
  }
  appendEvents(sid, inputs) {
    ensure(Array.isArray(inputs) && inputs.length <= 100, '每批最多100个事件');
    return this.change(state => {
      const s = this.session(sid, state); this.active(s);
      const result = [];
      for (const input of inputs) {
        ensure(typeof input.clientId === 'string' && input.clientId.length <= 160, '事件缺少有效的客户端编号');
        let event = s.events.find(e => e.clientId === input.clientId);
        if (!event) {
          const time = new Date(input.occurredAt || now());
          ensure(Number.isFinite(time.getTime()), '事件发生时间无效');
          event = { ...cleanEvent(input), id: id('E'), clientId: input.clientId, sessionId: sid,
            occurredAt: time.toISOString(), collectedAt: now(), sequence: s.events.length + 1 };
          s.events.push(event);
        }
        result.push(event);
      }
      for (const issue of s.issues) {
        issue.eventIds = nearbyEvents(s, s.observations.filter(o => issue.observationIds.includes(o.id))).map(e => e.id);
      }
      return result;
    });
  }
  validateReferences(s, ids) {
    for (const eid of ids) ensure(s.evidence.some(e => e.id === eid), '证据不属于该会话或不存在');
    return [...new Set(ids)];
  }
  addEvidence(sid, input, { allowEnded = false } = {}) {
    const s = this.session(sid);
    if (!allowEnded) this.active(s);
    const mimeType = String(input.mimeType || '').split(';')[0];
    ensure(MIME[mimeType], '不支持的证据文件类型');
    ensure(typeof input.base64 === 'string' && /^[A-Za-z0-9+/]*={0,2}$/.test(input.base64) && input.base64.length % 4 === 0, '附件编码无效');
    const bytes = Buffer.from(input.base64, 'base64');
    ensure(bytes.length > 0 && bytes.length <= 64 * 1024 * 1024, '附件不能为空，且每个文件不能超过64MB');
    const existing = input.clientId && s.evidence.find(e => e.clientId === input.clientId);
    if (existing) return clone(existing);
    const eid = id('V');
    const relative = `evidence/${sid}/${eid}.${MIME[mimeType]}`;
    const target = path.join(this.directory, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    fs.writeFileSync(target, bytes, { mode: 0o600, flag: 'wx' });
    try {
      return this.change(state => {
        const session = this.session(sid, state);
        if (!allowEnded) this.active(session);
        const evidence = { id: eid, sessionId: sid, clientId: text(input.clientId, 160), type: mimeType.split('/')[0], mimeType,
          path: relative, occurredAt: now(), offsetMs: Math.max(0, Number(input.offsetMs) || 0),
          sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length,
          source: text(input.source || '人工上传', 200), captureStatus: '已保存' };
        session.evidence.push(evidence); return evidence;
      });
    } catch (error) { fs.unlinkSync(target); throw error; }
  }
  readEvidence(sid, eid) {
    const evidence = this.session(sid).evidence.find(e => e.id === eid);
    ensure(evidence, '证据不存在或不属于该会话', 404);
    const base = fs.realpathSync(this.directory);
    const target = path.resolve(base, evidence.path);
    ensure(target.startsWith(base + path.sep), '证据路径越界', 400);
    ensure(fs.existsSync(target), `缺少证据附件：${eid}`, 409);
    ensure(fs.realpathSync(target).startsWith(base + path.sep), '证据符号链接越界', 400);
    const bytes = fs.readFileSync(target);
    ensure(createHash('sha256').update(bytes).digest('hex') === evidence.sha256, `证据摘要不匹配：${eid}`, 409);
    return { evidence: clone(evidence), bytes };
  }
  deleteMedia(sid, eid) {
    const evidence = this.session(sid).evidence.find(e => e.id === eid); ensure(evidence, '媒体不存在', 404);
    ensure(['audio', 'video'].includes(evidence.type), '这里只能删除录像或语音');
    return this.deleteEvidence(sid, eid);
  }
  withDeletedFiles(evidence, mutate) {
    const base = fs.realpathSync(this.directory), staged = [];
    try {
      for (const e of evidence) {
        const target = path.resolve(base, e.path), pending = target + '.deleting';
        const directory = path.join(base, 'evidence', e.sessionId);
        ensure(target.startsWith(directory + path.sep), '证据路径越界');
        if (fs.existsSync(path.dirname(target))) ensure(fs.realpathSync(path.dirname(target)) === directory, '证据目录越界');
        if (fs.existsSync(target)) {
          ensure(!fs.lstatSync(target).isSymbolicLink(), '证据符号链接越界');
          fs.renameSync(target, pending); staged.push({ target, pending });
        }
      }
      mutate();
    } catch (error) {
      for (const { target, pending } of staged.reverse()) fs.renameSync(pending, target);
      throw error;
    }
    for (const { pending } of staged) {
      try { fs.unlinkSync(pending); }
      catch { throw new Error('记录已移除，但附件清理未完成，重启服务后会继续清理'); }
    }
    return { deleted: true };
  }
  deleteEvidence(sid, eid) {
    const evidence = this.session(sid).evidence.find(e => e.id === eid); ensure(evidence, '附件不存在', 404);
    return this.withDeletedFiles([evidence], () => this.change(state => {
        const s = this.session(sid, state);
        const strip = issue => visitIssue(issue, snapshot => {
          snapshot.evidenceIds = snapshot.evidenceIds.filter(id => id !== eid); delete snapshot.annotations?.[eid];
        });
        s.evidence = s.evidence.filter(e => e.id !== eid);
        for (const o of s.observations) o.evidenceIds = o.evidenceIds.filter(id => id !== eid);
        for (const i of s.issues) {
          let referenced = false;
          visitIssue(i, snapshot => { if (snapshot.evidenceIds.includes(eid)) referenced = true; });
          strip(i); if (referenced) { i.revision++; i.updatedAt = now(); }
        }
        for (const t of Object.values(state.tasks).filter(t => t.sessionId === sid)) strip(t.issue);
        s.aiDrafts = []; return true;
    }));
  }
  deleteIssue(sid, iid, revision) {
    return this.deleteIssues(sid, [{ id: iid, revision }]);
  }
  deleteIssues(sid, inputs) {
    const s = this.session(sid);
    ensure(array(inputs).length > 0, '请选择要删除的记录');
    const ids = new Set();
    for (const input of inputs) {
      const issue = s.issues.find(i => i.id === input?.id); ensure(issue, '记录不存在或不属于当前组', 404);
      ensure(!ids.has(issue.id), '删除记录不能重复'); ids.add(issue.id);
      ensure(input.revision == null || Number(input.revision) === issue.revision, '记录已被修改，请刷新后再删除', 409);
    }
    const observations = new Set(), retained = new Set(), candidates = new Set();
    const deletedObservations = new Set();
    for (const i of s.issues.filter(i => !ids.has(i.id))) visitIssue(i, snapshot => {
      for (const oid of snapshot.observationIds) observations.add(oid);
      for (const eid of snapshot.evidenceIds) retained.add(eid);
    });
    for (const i of s.issues.filter(i => ids.has(i.id))) visitIssue(i, snapshot => {
      for (const eid of snapshot.evidenceIds) candidates.add(eid);
      for (const oid of snapshot.observationIds) deletedObservations.add(oid);
    });
    const removedObservations = s.observations.filter(o => deletedObservations.has(o.id) && !observations.has(o.id));
    for (const o of s.observations) for (const eid of o.evidenceIds) (removedObservations.includes(o) ? candidates : retained).add(eid);
    for (const t of Object.values(this.state.tasks).filter(t => t.sessionId === sid && !ids.has(t.issueId))) visitIssue(t.issue, snapshot => {
      for (const eid of snapshot.evidenceIds) retained.add(eid);
    });
    const files = s.evidence.filter(e => candidates.has(e.id) && !retained.has(e.id));
    return this.withDeletedFiles(files, () => this.change(state => {
      const session = this.session(sid, state);
      session.issues = session.issues.filter(i => !ids.has(i.id));
      session.observations = session.observations.filter(o => !removedObservations.some(removed => removed.id === o.id));
      session.evidence = session.evidence.filter(e => !files.some(file => file.id === e.id));
      const unlink = snapshot => {
        if (ids.has(snapshot.splitFrom)) delete snapshot.splitFrom;
        if (ids.has(snapshot.duplicateOf)) { snapshot.duplicateOf = null; if (snapshot.confirmationStatus === '重复') snapshot.confirmationStatus = '待确认'; }
      };
      for (const i of session.issues) {
        if (ids.has(i.splitFrom) || ids.has(i.duplicateOf)) { i.revision++; i.updatedAt = now(); }
        visitIssue(i, unlink);
      }
      for (const [tid, t] of Object.entries(state.tasks).filter(([, t]) => t.sessionId === sid)) {
        if (ids.has(t.issueId)) delete state.tasks[tid]; else visitIssue(t.issue, unlink);
      }
      session.aiDrafts = []; return true;
    }));
  }
  deleteSession(sid) {
    return this.deleteSessions([sid]);
  }
  deleteSessions(sessionIds) {
    ensure(array(sessionIds).length > 0, '请选择要删除的历史组');
    const ids = new Set(sessionIds); ensure(ids.size === sessionIds.length, '历史组不能重复');
    const files = sessionIds.flatMap(sid => this.session(sid).evidence);
    return this.withDeletedFiles(files, () => this.change(state => {
      for (const sid of ids) delete state.sessions[sid];
      for (const [tid, task] of Object.entries(state.tasks)) if (ids.has(task.sessionId)) delete state.tasks[tid];
      return true;
    }));
  }
  markIssue(sid, input, capture = false) {
    return this.change(state => {
      const s = this.session(sid, state); if (capture) this.active(s);
      ensure(text(input.comment || input.title).trim(), '请填写观察或问题标题');
      const target = input.issueId && s.issues.find(i => i.id === input.issueId);
      ensure(!input.issueId || target, '补图的问题不存在或不属于当前会话', 404);
      const repeated = input.clientId && s.observations.find(o => o.clientId === input.clientId);
      if (repeated) {
        const issue = s.issues.find(i => i.observationIds.includes(repeated.id));
        ensure(issue && (!target || issue.id === target.id), '此截图已关联其他问题', 409); return issue;
      }
      const old = input.clientId && s.issues.find(i => i.clientId === input.clientId);
      if (old) return old;
      const evidenceIds = this.validateReferences(s, array(input.evidenceIds || []));
      const observation = { id: id('O'), occurredAt: now(), offsetMs: Math.max(0, input.offsetMs != null && Number.isFinite(Number(input.offsetMs)) ? Number(input.offsetMs) : Date.now() - Date.parse(s.session.startedAt)),
        clientId: text(input.clientId, 160), comment: text(input.comment), source: text(input.source || '文字评论', 100), url: redactUrl(input.url), evidenceIds };
      observation.target = cleanTarget(input.target);
      observation.intent = input.intent === 'change' ? 'change' : 'issue';
      const annotations = observation.target ? Object.fromEntries(evidenceIds.filter(eid => s.evidence.find(e => e.id === eid)?.type === 'image').map(eid => [eid, [observation.target.rect]])) : {};
      s.observations.push(observation);
      if (target) {
        const snapshot = clone(target); delete snapshot.history;
        Object.assign(target.annotations, annotations);
        target.observationIds.push(observation.id); target.evidenceIds = [...new Set([...target.evidenceIds, ...evidenceIds])];
        target.eventIds = nearbyEvents(s, s.observations.filter(o => target.observationIds.includes(o.id))).map(e => e.id);
        target.history.push({ at: now(), value: snapshot }); target.revision++; target.updatedAt = now(); return target;
      }
      const issue = { id: id('I'), createdAt: now(), updatedAt: now(), clientId: text(input.clientId, 160), revision: 1, title: text(input.title || input.comment, 200),
        observationIds: [observation.id], steps: [], actual: text(input.comment), expected: '', expectedSource: '', acceptanceCriteria: [],
        evidenceIds, eventIds: nearbyEvents(s, [observation]).map(e => e.id), questions: [], rootCause: null,
        confirmationStatus: '待确认', workStatus: '待处理', deliveries: [], duplicateOf: null, annotations, history: [] };
      s.issues.push(issue); return issue;
    });
  }
  updateIssue(sid, iid, patch) {
    return this.change(state => {
      const s = this.session(sid, state), issue = s.issues.find(i => i.id === iid);
      ensure(issue, '问题不存在', 404);
      ensure(Number(patch.revision) === issue.revision, '问题已被修改，请刷新后再保存', 409);
      if (patch.confirmationStatus != null) ensure(CONFIRMATIONS.includes(patch.confirmationStatus), '确认状态无效');
      const snapshot = clone(issue); delete snapshot.history;
      for (const key of ['title', 'actual', 'expected', 'expectedSource']) if (patch[key] != null) issue[key] = text(patch[key]);
      for (const key of ['steps', 'acceptanceCriteria', 'questions']) if (patch[key] != null) issue[key] = strings(patch[key]);
      if (patch.evidenceIds) issue.evidenceIds = this.validateReferences(s, array(patch.evidenceIds));
      if (patch.confirmationStatus) issue.confirmationStatus = patch.confirmationStatus;
      issue.history.push({ at: now(), value: snapshot }); issue.revision++; issue.updatedAt = now();
      return issue;
    });
  }
  relateIssue(sid, iid, input) {
    return this.change(state => {
      const s = this.session(sid, state), issue = s.issues.find(i => i.id === iid);
      ensure(issue, '问题不存在', 404);
      if (input.action === 'split') {
        const copy = clone(issue);
        copy.id = id('I'); copy.clientId = ''; copy.revision = 1; copy.history = []; copy.deliveries = [];
        copy.createdAt = now(); copy.updatedAt = now();
        copy.title = text(input.title || `${issue.title}（独立问题）`, 200); copy.duplicateOf = null;
        copy.confirmationStatus = '待确认'; copy.workStatus = '待处理'; copy.splitFrom = iid;
        s.issues.push(copy); return copy;
      }
      ensure(input.action === 'merge' && input.targetId !== iid, '请指定不同的合并目标');
      const target = s.issues.find(i => i.id === input.targetId);
      ensure(target && !target.duplicateOf && !issue.duplicateOf, '合并目标无效或已是重复问题');
      target.evidenceIds = [...new Set([...target.evidenceIds, ...issue.evidenceIds])];
      target.observationIds = [...new Set([...target.observationIds, ...issue.observationIds])];
      target.eventIds = [...new Set([...target.eventIds, ...issue.eventIds])];
      target.revision++; target.updatedAt = now(); issue.duplicateOf = target.id; issue.confirmationStatus = '重复'; issue.revision++; issue.updatedAt = now();
      return target;
    });
  }
  annotate(sid, iid, input) {
    return this.change(state => {
      const s = this.session(sid, state), issue = s.issues.find(i => i.id === iid);
      ensure(issue && issue.evidenceIds.includes(input.evidenceId), '只能圈画本问题引用的截图');
      ensure(s.evidence.find(e => e.id === input.evidenceId)?.type === 'image', '只能圈画图片');
      const rects = array(input.rects).slice(0, 100).map(r => {
        for (const key of ['x', 'y', 'width', 'height']) ensure(Number.isFinite(r[key]) && r[key] >= 0 && r[key] <= 1, '圈画坐标无效');
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      });
      issue.annotations[input.evidenceId] = rects; issue.revision++; issue.updatedAt = now(); return issue;
    });
  }
  createTasks(sid, issueIds) {
    return this.change(state => {
      const s = this.session(sid, state);
      return array(issueIds).map(iid => {
        const issue = s.issues.find(i => i.id === iid);
        ensure(issue?.confirmationStatus === '已确认缺陷' && !issue.duplicateOf, '仅已确认的独立缺陷可以交接给Agent');
        ensure(issue.workStatus !== '已关闭', '已关闭的问题不能再创建处理任务', 409);
        let task = Object.values(state.tasks).find(t => t.issueId === iid && (t.revision === issue.revision || t.status === 'pending'));
        if (!task) {
          ensure(!Object.values(state.tasks).some(t => t.issueId === iid && t.status === 'claimed'), '此问题仍有Agent处理中，请先等待回传', 409);
          const required = ['repository', 'appVersion', 'reproduce', 'testData'];
          task = { id: id('T'), sessionId: sid, issueId: iid, revision: issue.revision, issue: clone(issue), context: clone(s.session),
            missingContext: [...required.filter(k => !s.session[k]), ...(!issue.acceptanceCriteria.length ? ['acceptanceCriteria'] : [])],
            status: 'pending', claimant: null, claimToken: null, result: null, createdAt: now() };
          state.tasks[task.id] = task;
        } else if (task.status === 'pending') {
          task.revision = issue.revision; task.issue = clone(issue);
          task.context = clone(s.session);
          task.missingContext = [...['repository', 'appVersion', 'reproduce', 'testData'].filter(k => !s.session[k]), ...(!issue.acceptanceCriteria.length ? ['acceptanceCriteria'] : [])];
        }
        return this.publicTask(task);
      });
    });
  }
  publicTask(task) { const copy = clone(task); delete copy.claimToken; return copy; }
  listTasks() { return Object.values(this.state.tasks).map(t => this.publicTask(t)); }
  claimTask(tid, claimant) {
    ensure(text(claimant, 200).trim(), '领取者不能为空');
    return this.change(state => {
      const task = state.tasks[tid]; ensure(task, '任务不存在', 404);
      ensure(task.status === 'pending', '任务已领取或已回传', 409);
      const issue = this.session(task.sessionId, state).issues.find(i => i.id === task.issueId);
      ensure(issue?.confirmationStatus === '已确认缺陷' && !issue.duplicateOf && issue.workStatus !== '已关闭', '问题当前不可领取，请在工作台核对状态', 409);
      ensure(issue.revision === task.revision, '问题已有新修订，请在工作台重新创建任务以更新交接内容', 409);
      ensure(!Object.values(state.tasks).some(t => t.issueId === task.issueId && t.status === 'claimed'), '此问题已有Agent处理中', 409);
      task.status = 'claimed'; task.claimant = text(claimant, 200); task.claimToken = randomBytes(24).toString('hex');
      task.claimedAt = now(); issue.workStatus = '处理中'; issue.updatedAt = now();
      return task;
    });
  }
  reportTask(tid, input) {
    return this.change(state => {
      const task = state.tasks[tid]; ensure(task, '任务不存在', 404);
      ensure(task.claimToken && task.claimToken === input.claimToken, '领取凭证不匹配', 403);
      const report = {};
      ensure(typeof input.reproduced === 'boolean', '必须说明是否复现'); report.reproduced = input.reproduced;
      for (const key of ['summary', 'codeReference', 'verification', 'remaining']) {
        ensure(typeof input[key] === 'string' && (key === 'remaining' || input[key].trim()), `回传缺少字段：${key}`);
        report[key] = text(input[key]);
      }
      if (task.status === 'reported') {
        ensure(JSON.stringify(task.result) === JSON.stringify(report), '已经回传不同结果', 409); return this.publicTask(task);
      }
      ensure(task.status === 'claimed', '任务尚未领取', 409);
      task.status = 'reported'; task.result = report; task.reportedAt = now();
      const issue = this.session(task.sessionId, state).issues.find(i => i.id === task.issueId);
      issue.workStatus = '待回归'; issue.updatedAt = now(); return this.publicTask(task);
    });
  }
  regress(sid, iid, input) {
    return this.change(state => {
      const issue = this.session(sid, state).issues.find(i => i.id === iid);
      ensure(issue && issue.workStatus === '待回归', '问题尚未进入待回归', 409);
      ensure(typeof input.passed === 'boolean' && text(input.note).trim(), '请记录回归结果及依据');
      issue.regression = { passed: input.passed, note: text(input.note), at: now() };
      issue.workStatus = input.passed ? '已关闭' : '待处理'; issue.revision++; issue.updatedAt = now(); return issue;
    });
  }
  saveDrafts(sid, drafts) {
    return this.change(state => { const s = this.session(sid, state); s.aiDrafts.push({ id: id('D'), at: now(), drafts }); return s.aiDrafts.at(-1); });
  }
}
