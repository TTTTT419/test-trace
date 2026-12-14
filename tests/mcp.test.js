import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createApplication } from '../server/app.js';
import { testDirectory, png } from './helpers.js';

async function resultFixture(t) {
  const dir = testDirectory(), { store, server } = createApplication({ dataDir: dir, aiConfig: {} });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const connection = path.join(dir, 'connection.json');
  fs.writeFileSync(connection, JSON.stringify({ token: store.state.token, baseUrl: `http://127.0.0.1:${server.address().port}` }), { mode: 0o600 });
  return { store, async connect(env = {}) {
    const client = new Client({ name: '结果提取验证', version: '0.1.0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.resolve('mcp/server.js')],
      env: { PATH: process.env.PATH, TRACE_CONNECTION_FILE: connection, ...env } }));
    t.after(() => client.close());
    return { client, call: (name, args = {}) => client.callTool({ name, arguments: args }) };
  } };
}

test('MCP直接提取问题结果、逐图备注与附近操作，分页明确且不跳过最新空会话', async t => {
  const { store, connect } = await resultFixture(t), { call } = await connect();
  const noSessions = await call('get_test_results'); assert.equal(noSessions.isError, undefined); assert.equal(noSessions.structuredContent.session, null);
  const s = store.createSession({ title: '结果提取合成验证', synthetic: true });
  const sid = s.session.id, start = Date.parse(s.session.startedAt);
  const before = store.appendEvents(sid, [{ clientId: '保存', type: 'click', occurredAt: new Date(start + 8000).toISOString(), data: { label: '保存客户' } }])[0];
  const e = store.addEvidence(sid, { base64: png, mimeType: 'image/png', offsetMs: 10000 });
  const issue = store.markIssue(sid, { comment: '保存后没有反馈', evidenceIds: [e.id], offsetMs: 10000 });
  store.markIssue(sid, { issueId: issue.id, comment: '第二张图的备注', offsetMs: 12000, evidenceIds: [e.id] });
  store.annotate(sid, issue.id, { evidenceId: e.id, rects: [{ x: .1, y: .2, width: .5, height: .4 }] });
  const after = store.appendEvents(sid, [{ clientId: '错误', type: 'error', occurredAt: new Date(start + 11000).toISOString(), data: { message: '保存失败' } }])[0];
  store.appendEvents(sid, [{ clientId: '远处', type: 'click', occurredAt: new Date(start + 150000).toISOString(), data: { label: '不相关操作' } }]);
  store.markIssue(sid, { comment: '另一条独立问题', offsetMs: 160000 });
  const empty = store.createSession({ title: '最新尚未标记', synthetic: true });
  const latest = await call('get_test_results'); assert.equal(latest.isError, undefined);
  assert.equal(latest.structuredContent.session.id, empty.session.id); assert.equal(latest.structuredContent.summary.issueCount, 0);
  const result = await call('get_test_results', { sessionId: sid, limit: 1 }); assert.equal(result.isError, undefined);
  const data = result.structuredContent; assert.equal(data.synthetic, true); assert.equal(data.summary.issueCount, 2);
  assert.deepEqual(data.page, { offset: 0, limit: 1, total: 2, nextOffset: 1 });
  assert.equal(data.issues[0].actual, '保存后没有反馈'); assert.equal(data.issues[0].observations[1].comment, '第二张图的备注');
  assert.equal(data.issues[0].observations[0].time, '00:10');
  assert.deepEqual(data.issues[0].observations[0].nearbyEvents.map(e => e.id), [before.id, after.id]);
  assert.equal(data.issues[0].observations[0].nearbyEvents[0].description, '点击：保存客户');
  assert.equal(data.evidence[0].annotations[0].rects[0].width, .5);
  assert.equal(data.evidence[0].path, undefined); assert.equal(JSON.stringify(data).includes(store.state.token), false);
  const next = await call('get_test_results', { sessionId: sid, offset: data.page.nextOffset, limit: 1 });
  assert.equal(next.structuredContent.issues[0].actual, '另一条独立问题'); assert.equal(next.structuredContent.page.nextOffset, null);
  assert.equal((await call('get_test_results', { sessionId: sid, limit: 0 })).isError, true);
});

test('修复指令只取指定修订和关联截图，拒绝错组、过期和已删除的记录', async t => {
  const { store, connect } = await resultFixture(t);
  const sid = store.createSession({ title: '点选交接', synthetic: true }).session.id;
  const shared = store.addEvidence(sid, { mimeType: 'image/png', base64: png });
  const unrelated = store.addEvidence(sid, { mimeType: 'image/png', base64: png });
  const other = store.markIssue(sid, { comment: '不应取到的备注', evidenceIds: [shared.id, unrelated.id] });
  store.annotate(sid, other.id, { evidenceId: shared.id, rects: [{ x: 0, y: 0, width: .4, height: .2 }] });
  const issue = store.markIssue(sid, { comment: '保存后提示没有消失', evidenceIds: [shared.id] });
  const empty = store.createSession({ title: '刚开的空会话' });
  const { call } = await connect({ TRACE_MCP_READ_ONLY: '1' });
  const pin = { sessionId: sid, issueId: issue.id, revision: issue.revision };
  const result = await call('get_test_results', pin);
  assert.equal(result.isError, undefined);
  const view = result.structuredContent;
  assert.deepEqual(view.issues.map(i => i.id), [issue.id]);
  assert.equal(view.page.nextOffset, null);
  assert.equal(view.summary.observationCount, 1);
  assert.deepEqual(view.evidence.map(e => e.id), [shared.id]);
  assert.deepEqual(view.evidence[0].annotations, []);
  assert.ok(!JSON.stringify(view).includes(other.id));
  for (const args of [{ issueId: issue.id }, { sessionId: sid, revision: 1 }, { ...pin, sessionId: empty.session.id }, { ...pin, offset: 1 }]) {
    assert.equal((await call('get_test_results', args)).isError, true);
  }
  store.updateIssue(sid, issue.id, { revision: 1, actual: '更新后的备注' });
  assert.equal((await call('get_test_results', pin)).isError, true);
  assert.equal((await call('get_test_results', { ...pin, revision: 2 })).structuredContent.issues[0].actual, '更新后的备注');
  store.deleteIssue(sid, issue.id, 2);
  assert.equal((await call('get_test_results', pin)).isError, true);
});

test('只读MCP可直接提取限定会话，不能领取或回传且不会改写结果', async t => {
  const { store, connect } = await resultFixture(t), s = store.createSession({ title: '限定读取' }), sid = s.session.id;
  const issue = store.markIssue(sid, { comment: '用户确认的记录' });
  store.updateIssue(sid, issue.id, { revision: 1, confirmationStatus: '已确认缺陷' });
  const [task] = store.createTasks(sid, [issue.id]);
  const other = store.createSession({ title: '范围外记录' });
  const original = JSON.stringify(store.state);
  const { client, call } = await connect({ TRACE_MCP_READ_ONLY: '1', TRACE_MCP_SESSION: sid });
  const tools = (await client.listTools()).tools;
  assert.equal(tools.some(t => t.name === 'claim_task' || t.name === 'report_task_result'), false);
  assert.ok(tools.every(t => t.annotations.readOnlyHint));
  const result = await call('get_test_results'); assert.equal(result.structuredContent.session.id, sid);
  assert.equal((await call('get_test_results', { sessionId: other.session.id })).isError, true);
  assert.equal((await call('claim_task', { taskId: task.id, claimant: '不应领取' })).isError, true);
  assert.equal(JSON.stringify(store.state), original);
});

test('MCP截图以标准图像内容返回原图及框选，拒绝跨会话、媒体与超限附件', async t => {
  const { store, connect } = await resultFixture(t), s = store.createSession({ title: '图像证据读取' }), sid = s.session.id;
  const e = store.addEvidence(sid, { base64: png, mimeType: 'image/png' });
  const issue = store.markIssue(sid, { comment: '这里需要修改', evidenceIds: [e.id] });
  store.annotate(sid, issue.id, { evidenceId: e.id, rects: [{ x: .1, y: .2, width: .5, height: .4 }] });
  const media = store.addEvidence(sid, { base64: 'YWJj', mimeType: 'video/webm' });
  const large = store.addEvidence(sid, { base64: Buffer.alloc(8 * 1024 * 1024 + 1).toString('base64'), mimeType: 'image/png' });
  const other = store.createSession({ title: '其他会话' });
  const { call } = await connect({ TRACE_MCP_READ_ONLY: '1', TRACE_MCP_SESSION: sid });
  const result = await call('read_screenshot', { sessionId: sid, evidenceId: e.id });
  assert.equal(result.isError, undefined); assert.equal(result.content[1].type, 'image'); assert.equal(result.content[1].data, png); assert.equal(result.content[1].mimeType, 'image/png');
  assert.deepEqual(JSON.parse(result.content[0].text).annotations[0], { issueId: issue.id, rects: [{ x: .1, y: .2, width: .5, height: .4 }] });
  for (const input of [{ sessionId: other.session.id, evidenceId: e.id }, { sessionId: sid, evidenceId: media.id }, { sessionId: sid, evidenceId: large.id }, { sessionId: sid, evidenceId: '../../package.json' }]) {
    assert.equal((await call('read_screenshot', input)).isError, true);
  }
});

test('官方MCP客户端实际握手、读取、唯一领取、受限证据及回传', async t => {
  const dir = testDirectory(), { store, server } = createApplication({ dataDir: dir, aiConfig: {} });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => new Promise(resolve => server.close(resolve)));
  fs.writeFileSync(path.join(dir, 'connection.json'), JSON.stringify({ token: store.state.token, baseUrl: `http://127.0.0.1:${server.address().port}` }), { mode: 0o600 });
  const s = store.createSession({ title: 'MCP真实协议合成数据验证', synthetic: true }), sid = s.session.id;
  const e = store.addEvidence(sid, { base64: png, mimeType: 'image/png' }), issue = store.markIssue(sid, { comment: '合成观察', evidenceIds: [e.id] });
  store.updateIssue(sid, issue.id, { revision: 1, confirmationStatus: '已确认缺陷' }); const [task] = store.createTasks(sid, [issue.id]);
  const client = new Client({ name: 'test-trace-验证客户端', version: '0.1.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [path.resolve('mcp/server.js')], env: { PATH: process.env.PATH, TRACE_CONNECTION_FILE: path.join(dir, 'connection.json'), TRACE_MCP_SESSION: sid } });
  await client.connect(transport); t.after(() => client.close());
  const tools = await client.listTools(); assert.ok(tools.tools.some(x => x.name === 'report_task_result'));
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  assert.equal((await call('list_sessions')).isError, undefined);
  const read = await call('read_evidence', { sessionId: sid, evidenceId: e.id }); assert.equal(JSON.parse(read.content[0].text).base64, png);
  assert.equal((await call('read_evidence', { sessionId: '其他会话', evidenceId: '../../package.json' })).isError, true);
  const claim = await call('claim_task', { taskId: task.id, claimant: '真实协议验证客户端（合成任务）' });
  const claimed = JSON.parse(claim.content[0].text); assert.ok(claimed.claimToken);
  assert.equal((await call('claim_task', { taskId: task.id, claimant: '重复领取' })).isError, true);
  const result = await call('report_task_result', { taskId: task.id, claimToken: claimed.claimToken, reproduced: false, summary: '合成任务回传', codeReference: '未修改真实代码', verification: '官方SDK协议验证', remaining: '不是实际缺陷修复' });
  assert.equal(result.isError, undefined); assert.equal(store.getSession(sid).issues[0].workStatus, '待回归');
});
