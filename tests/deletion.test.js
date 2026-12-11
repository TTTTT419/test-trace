import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Store } from '../server/store.js';
import { createApplication } from '../server/app.js';
import { exportSession, handoffDocument } from '../server/export.js';
import { issueFixture, png, testDirectory } from './helpers.js';

test('批量删除记录一次保存，保留未选记录的共用附件和观察', () => {
  const { store, sid, issue, evidence, directory } = issueFixture();
  const second = store.relateIssue(sid, issue.id, { action: 'split' });
  const retained = store.relateIssue(sid, issue.id, { action: 'split' });
  const extra = store.addEvidence(sid, { mimeType: 'image/png', base64: png });
  store.markIssue(sid, { issueId: second.id, comment: '只属于所选记录', evidenceIds: [extra.id] });
  const input = [{ id: issue.id, revision: 1 }, { id: second.id, revision: 2 }];
  const before = store.getSession(sid), persist = store.persist.bind(store);
  store.persist = () => { throw new Error('合成批量保存失败'); };
  assert.throws(() => store.deleteIssues(sid, input), /批量保存失败/);
  assert.deepEqual(store.getSession(sid), before);
  assert.ok(fs.existsSync(path.join(directory, extra.path)));
  store.persist = persist;
  store.deleteIssues(sid, input);
  const s = new Store(directory).getSession(sid);
  assert.deepEqual(s.issues.map(i => i.id), [retained.id]);
  assert.deepEqual(s.evidence.map(e => e.id), [evidence.id]);
  assert.equal(s.observations.length, 1);
  assert.ok(fs.existsSync(path.join(directory, evidence.path)));
  assert.ok(!fs.existsSync(path.join(directory, extra.path)));
  assert.equal(s.issues[0].splitFrom, undefined);
});

test('批量删除先校验全部编号和修订，空选择或跨组记录均不删除', () => {
  const { store, sid, issue } = issueFixture();
  const second = store.markIssue(sid, { comment: '另一条备注' });
  const other = store.createSession({ title: '其他组' });
  const foreign = store.markIssue(other.session.id, { comment: '其他组备注' });
  const before = store.getSession(sid);
  for (const input of [[], [{ id: issue.id }, { id: second.id, revision: 99 }], [{ id: issue.id }, { id: foreign.id }], [{ id: issue.id }, { id: issue.id }]]) {
    assert.throws(() => store.deleteIssues(sid, input), /选择|修改|不存在|重复/);
    assert.deepEqual(store.getSession(sid), before);
  }
});

test('历史组批量删除原子回滚，成功后保留未选组并清理所选组的文件和任务', () => {
  const { store, sid, issue, evidence, directory } = issueFixture();
  const second = store.createSession({ title: '第二组' }), retained = store.createSession({ title: '保留组' });
  const audio = store.addEvidence(second.session.id, { mimeType: 'audio/webm', base64: Buffer.from('合成音频').toString('base64') });
  store.updateIssue(sid, issue.id, { revision: 1, confirmationStatus: '已确认缺陷' }); store.createTasks(sid, [issue.id]);
  const ids = [sid, second.session.id], before = structuredClone(store.state), persist = store.persist.bind(store);
  assert.throws(() => store.deleteSessions([sid, '不存在']), /不存在/);
  assert.deepEqual(store.state, before);
  store.persist = () => { throw new Error('合成整批失败'); };
  assert.throws(() => store.deleteSessions(ids), /整批失败/);
  assert.deepEqual(store.state, before);
  for (const e of [evidence, audio]) assert.ok(fs.existsSync(path.join(directory, e.path)));
  store.persist = persist; store.deleteSessions(ids);
  assert.deepEqual(new Store(directory).listSessions().map(s => s.id), [retained.session.id]);
  assert.equal(store.listTasks().length, 0);
  for (const e of [evidence, audio]) assert.ok(!fs.existsSync(path.join(directory, e.path)));
});

test('图片、语音和录像可独立删除，清理观察、圈画、历史和任务快照', () => {
  const { store, sid, issue, evidence, directory } = issueFixture();
  const audio = store.addEvidence(sid, { mimeType: 'audio/webm', base64: Buffer.from('合成语音').toString('base64') });
  const video = store.addEvidence(sid, { mimeType: 'video/webm', base64: Buffer.from('合成录像').toString('base64') });
  store.markIssue(sid, { issueId: issue.id, comment: '补充声音与录像', evidenceIds: [audio.id, video.id] });
  store.annotate(sid, issue.id, { evidenceId: evidence.id, rects: [{ x: 0, y: 0, width: 1, height: 1 }] });
  store.updateIssue(sid, issue.id, { revision: 3, confirmationStatus: '已确认缺陷' });
  store.createTasks(sid, [issue.id]);
  store.saveDrafts(sid, [{ issueId: issue.id, evidenceIds: [evidence.id] }]);
  const unrelated = store.markIssue(sid, { comment: '保留的另一条备注' });
  for (const e of [evidence, audio, video]) {
    assert.equal(store.deleteEvidence(sid, e.id).deleted, true);
    assert.ok(!fs.existsSync(path.join(directory, e.path)));
    assert.ok(!JSON.stringify(store.getSession(sid)).includes(e.id));
    assert.ok(!JSON.stringify(store.listTasks()).includes(e.id));
    assert.ok(!exportSession(store, sid, [issue.id]).bytes.includes(Buffer.from(e.id)));
    assert.ok(!handoffDocument(store, sid).markdown.includes(e.id));
  }
  const recovered = new Store(directory);
  assert.equal(recovered.getSession(sid).issues.length, 2);
  assert.equal(recovered.getSession(sid).issues.find(i => i.id === unrelated.id).revision, unrelated.revision);
  assert.equal(recovered.getSession(sid).issues[0].actual, issue.actual);
  assert.equal(recovered.getSession(sid).evidence.length, 0);
});

test('删除记录清除独占附件和任务，共用截图与观察保留到最后一条记录删除', () => {
  const { store, sid, issue, evidence, directory } = issueFixture();
  const copy = store.relateIssue(sid, issue.id, { action: 'split' });
  const extra = store.addEvidence(sid, { mimeType: 'image/png', base64: png });
  store.markIssue(sid, { issueId: issue.id, comment: '仅原记录包含', evidenceIds: [extra.id] });
  store.updateIssue(sid, issue.id, { revision: 2, confirmationStatus: '已确认缺陷' });
  const [task] = store.createTasks(sid, [issue.id]);
  const claim = store.claimTask(task.id, '合成领取者');
  store.saveDrafts(sid, [{ issueId: issue.id }]);
  store.deleteIssue(sid, issue.id, 3);
  const s = new Store(directory).getSession(sid);
  assert.deepEqual(s.issues.map(i => i.id), [copy.id]);
  assert.equal(s.issues[0].splitFrom, undefined);
  assert.equal(s.observations.length, 1);
  assert.deepEqual(s.evidence.map(e => e.id), [evidence.id]);
  assert.ok(fs.existsSync(path.join(directory, evidence.path)));
  assert.ok(!fs.existsSync(path.join(directory, extra.path)));
  assert.equal(store.listTasks().length, 0);
  assert.throws(() => store.reportTask(task.id, { claimToken: claim.claimToken }), /任务不存在/);
  store.deleteIssue(sid, copy.id);
  assert.equal(store.getSession(sid).observations.length, 0);
  assert.equal(store.getSession(sid).evidence.length, 0);
  assert.ok(!fs.existsSync(path.join(directory, evidence.path)));
});

test('多附件删除遇到保存失败或越界时整体回滚，旧修订不能删除记录', () => {
  const { store, sid, issue, evidence, directory } = issueFixture();
  const extra = store.addEvidence(sid, { mimeType: 'audio/webm', base64: Buffer.from('合成语音').toString('base64') });
  const before = store.getSession(sid), persist = store.persist.bind(store);
  store.persist = () => { throw new Error('合成保存失败'); };
  assert.throws(() => store.deleteSession(sid), /保存失败/);
  assert.deepEqual(store.getSession(sid), before);
  for (const e of [evidence, extra]) assert.ok(fs.existsSync(path.join(directory, e.path)));
  store.persist = persist;
  store.state.sessions[sid].evidence[1].path = '../../package.json';
  assert.throws(() => store.deleteSession(sid), /越界/);
  assert.ok(fs.existsSync(path.join(directory, evidence.path)));
  store.state.sessions[sid].evidence[1].path = extra.path;
  store.updateIssue(sid, issue.id, { revision: 1, actual: '新备注' });
  assert.throws(() => store.deleteIssue(sid, issue.id, 1), /已被修改/);
  assert.ok(fs.existsSync(path.join(directory, evidence.path)));
  store.deleteSession(sid);
  assert.equal(store.listSessions().length, 0);
  assert.throws(() => store.addEvidence(sid, { mimeType: 'image/png', base64: png }), /不存在/);
  assert.equal(new Store(directory).listSessions().length, 0);
  for (const e of [evidence, extra]) assert.ok(!fs.existsSync(path.join(directory, e.path)));
});

test('删除整个历史组清理其任务并保留其他组，重启完成已删除组的暂存清理', () => {
  const { store, sid, issue, evidence, directory } = issueFixture();
  const other = store.createSession({ title: '保留的合成历史组' });
  store.updateIssue(sid, issue.id, { revision: 1, confirmationStatus: '已确认缺陷' });
  store.createTasks(sid, [issue.id]);
  store.deleteSession(sid);
  assert.deepEqual(store.listSessions().map(s => s.id), [other.session.id]);
  assert.equal(store.listTasks().length, 0);
  const pending = path.join(directory, evidence.path) + '.deleting';
  fs.mkdirSync(path.dirname(pending), { recursive: true }); fs.writeFileSync(pending, '合成中断残留');
  new Store(directory);
  assert.ok(!fs.existsSync(pending));
});

test('删除接口仅允许工作台，删组后录制预留凭证和迟到请求不能恢复数据', async t => {
  const { server, store } = createApplication({ dataDir: testDirectory(), aiConfig: {} });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (route, input = {}, headers = {}) => fetch(base + '/api' + route, { method: 'POST', headers: {
    authorization: `Bearer ${store.state.token}`, 'content-type': 'application/json', 'x-trace-client': 'workbench', ...headers
  }, body: JSON.stringify(input) });
  const s = store.createSession({ title: '删除接口合成验证' }), sid = s.session.id;
  const e = store.addEvidence(sid, { mimeType: 'image/png', base64: png });
  const issue = store.markIssue(sid, { comment: '待删除', evidenceIds: [e.id] });
  const ext = 'b'.repeat(32), extensionHeaders = { 'x-trace-client': 'extension', 'x-trace-extension': ext, origin: `chrome-extension://${ext}` };
  assert.equal((await post('/pair', {}, extensionHeaders)).status, 200);
  for (const route of [`/sessions/${sid}/delete`, `/sessions/${sid}/issues/${issue.id}/delete`, `/sessions/${sid}/evidence/${e.id}/delete`]) {
    for (const headers of [extensionHeaders, { 'x-trace-client': 'mcp' }, { origin: 'https://evil.test' }]) assert.equal((await post(route, {}, headers)).status, 403);
  }
  for (const route of [`/sessions/delete`, `/sessions/${sid}/issues/delete`]) {
    for (const headers of [extensionHeaders, { 'x-trace-client': 'mcp' }]) assert.equal((await post(route, {}, headers)).status, 403);
  }
  assert.equal((await post(`/sessions/${sid}/evidence/${e.id}/delete`)).status, 200);
  assert.equal((await post(`/sessions/${sid}/issues/${issue.id}/delete`, { revision: 1 })).status, 409);
  assert.equal((await post(`/sessions/${sid}/issues/delete`, { issues: [{ id: issue.id, revision: 2 }] })).status, 200);
  const { reservation } = await (await post(`/sessions/${sid}/media-start`, { type: 'audio' })).json();
  assert.equal((await post(`/sessions/delete`, { sessionIds: [sid] })).status, 200);
  assert.equal((await post(`/sessions/${sid}/evidence`, { reservation, mimeType: 'audio/webm', base64: Buffer.from('迟到语音').toString('base64') })).status, 400);
  assert.equal((await post(`/sessions/${sid}/issues`, { comment: '迟到备注' })).status, 404);
  assert.equal(store.listSessions().length, 0);
});
