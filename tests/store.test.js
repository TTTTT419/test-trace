import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Store } from '../server/store.js';
import { fixture, issueFixture, png } from './helpers.js';

test('问题按标记现场时间关联前后操作，迟到事件也能归入且排除远处操作', () => {
  const { store, sid, directory } = fixture(), start = Date.parse(store.getSession(sid).session.startedAt);
  const at = ms => new Date(start + ms).toISOString();
  const [before, unrelated] = store.appendEvents(sid, [
    { clientId: '现场前点击', type: 'click', occurredAt: at(55000), data: { label: '保存客户' } },
    { clientId: '填写备注时的远处点击', type: 'click', occurredAt: at(150000), data: { label: '其他操作' } }
  ]);
  const e = store.addEvidence(sid, { mimeType: 'image/png', base64: png, offsetMs: 60000 });
  const issue = store.markIssue(sid, { comment: '实际问题', offsetMs: 60000, evidenceIds: [e.id] }, true);
  assert.deepEqual(issue.eventIds, [before.id]);
  const [after] = store.appendEvents(sid, [{ clientId: '现场后错误', type: 'error', occurredAt: at(65000), data: { message: '保存失败' } }]);
  assert.deepEqual(new Store(directory).getSession(sid).issues[0].eventIds, [before.id, after.id]);
  assert.ok(!store.getSession(sid).issues[0].eventIds.includes(unrelated.id));
});

test('同一问题补图保留每张图的备注时间与原始修订，重试不会重复追加或串会话', () => {
  const { store, sid, issue, evidence } = issueFixture();
  const extra = store.addEvidence(sid, { mimeType: 'image/png', base64: png, offsetMs: 5000 });
  const input = { issueId: issue.id, comment: '第二步观察', offsetMs: 5000, evidenceIds: [extra.id], clientId: '补充截图重试' };
  const updated = store.markIssue(sid, input, true);
  assert.equal(updated.id, issue.id); assert.equal(updated.revision, 2);
  assert.deepEqual(updated.evidenceIds, [evidence.id, extra.id]);
  assert.equal(updated.actual, '合成观察：列表没有记录');
  assert.equal(store.getSession(sid).issues.length, 1); assert.equal(store.getSession(sid).observations[1].comment, '第二步观察');
  assert.equal(store.getSession(sid).observations[1].offsetMs, 5000);
  store.markIssue(sid, input, true); assert.equal(store.getSession(sid).observations.length, 2);
  assert.deepEqual(updated.history[0].value.evidenceIds, [evidence.id]);
  const other = store.createSession({ title: '另一个会话' });
  assert.throws(() => store.markIssue(other.session.id, { ...input, evidenceIds: [] }, true), /问题不存在|不属于/);
});

test('重启恢复、事件幂等、顺序及结束后拒写', () => {
  const { store, sid, directory } = fixture();
  const inputs = [{ clientId: 'a', type: 'click', occurredAt: '2026-01-01T00:00:00Z', data: {} }, { clientId: 'b', type: 'input', data: { value: '绝不存储的输入', field: 'password' } }];
  store.appendEvents(sid, inputs); store.appendEvents(sid, inputs);
  assert.equal(store.getSession(sid).events.length, 2); assert.deepEqual(store.getSession(sid).events.map(e => e.sequence), [1, 2]);
  assert.ok(!fs.readFileSync(store.file, 'utf8').includes('绝不存储的输入'));
  const recovered = new Store(directory); assert.equal(recovered.getSession(sid).events[0].clientId, 'a');
  recovered.setStatus(sid, 'paused'); assert.throws(() => recovered.appendEvents(sid, inputs), /已暂停/);
  recovered.setStatus(sid, 'recording'); recovered.setStatus(sid, 'ended');
  assert.throws(() => recovered.appendEvents(sid, inputs), /已结束/);
  assert.throws(() => recovered.markIssue(sid, { comment: '迟到采集' }, true), /已结束/);
  assert.throws(() => recovered.addEvidence(sid, { base64: png, mimeType: 'image/png' }), /已结束/);
  assert.throws(() => recovered.setStatus(sid, 'recording'), /不能继续/);
  assert.equal(recovered.markIssue(sid, { comment: '结束后的人工整理' }).actual, '结束后的人工整理');
});
test('保存失败不污染内存，附件失败不返回成功', () => {
  const { store, sid } = fixture(); const persist = store.persist.bind(store);
  store.persist = () => { throw new Error('合成磁盘写入失败'); };
  assert.throws(() => store.markIssue(sid, { comment: '不应成功' }), /磁盘/);
  assert.equal(store.getSession(sid).issues.length, 0);
  store.persist = persist;
});
test('独立标记、不串会话、乐观修订、拆分与重复关系保留原始观察', () => {
  const { store, sid, issue, evidence } = issueFixture();
  assert.equal(store.markIssue(sid, { comment: '重试', clientId: '合成标记' }).id, issue.id);
  const other = store.createSession({ title: '另一个合成会话' });
  assert.throws(() => store.markIssue(other.session.id, { comment: '不能串附件', evidenceIds: [evidence.id] }), /不属于/);
  const updated = store.updateIssue(sid, issue.id, { revision: 1, title: '人工修改' });
  assert.equal(updated.revision, 2); assert.throws(() => store.updateIssue(sid, issue.id, { revision: 1 }), /已被修改/);
  const copy = store.relateIssue(sid, issue.id, { action: 'split' }); assert.notEqual(copy.id, issue.id); assert.equal(copy.splitFrom, issue.id);
  store.relateIssue(sid, copy.id, { action: 'merge', targetId: issue.id });
  const s = store.getSession(sid); assert.equal(s.observations.length, 1); assert.equal(s.issues[1].duplicateOf, issue.id);
  store.annotate(sid, issue.id, { evidenceId: evidence.id, rects: [{ x: 0.1, y: 0.2, width: 0.4, height: 0.3 }] });
  assert.equal(store.getSession(sid).issues[0].annotations[evidence.id].length, 1);
});
test('任务稳定、重复创建与原子领取，回传待回归而非自动关闭', async () => {
  const { store, sid, issue, directory } = issueFixture();
  assert.throws(() => store.createTasks(sid, [issue.id]), /已确认/);
  store.updateIssue(sid, issue.id, { revision: 1, confirmationStatus: '已确认缺陷' });
  const [task] = store.createTasks(sid, [issue.id]); assert.equal(store.createTasks(sid, [issue.id])[0].id, task.id);
  assert.ok(task.missingContext.includes('appVersion'));
  store.updateSession(sid, { appVersion: '合成版本' });
  assert.ok(!store.createTasks(sid, [issue.id])[0].missingContext.includes('appVersion'));
  store.updateIssue(sid, issue.id, { revision: 2, title: '领取前修订的合成问题' });
  assert.throws(() => store.claimTask(task.id, '过期领取'), /新修订/);
  const [refreshed] = store.createTasks(sid, [issue.id]);
  assert.equal(refreshed.id, task.id); assert.equal(refreshed.issue.title, '领取前修订的合成问题');
  assert.equal(store.listTasks().length, 1);
  const results = await Promise.allSettled(['合成Agent甲', '合成Agent乙'].map(name => Promise.resolve().then(() => store.claimTask(task.id, name))));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  const claimed = results.find(r => r.status === 'fulfilled').value;
  const input = { claimToken: claimed.claimToken, reproduced: true, summary: '合成修复报告', codeReference: '合成代码引用', verification: '合成验证，不代表真实修复', remaining: '' };
  const recovered = new Store(directory);
  assert.throws(() => recovered.reportTask(task.id, { ...input, claimToken: '伪造凭证' }), /不匹配/);
  recovered.reportTask(task.id, input); recovered.reportTask(task.id, input);
  assert.equal(recovered.getSession(sid).issues[0].workStatus, '待回归');
  assert.ok(!JSON.stringify(recovered.listTasks()).includes(claimed.claimToken));
  recovered.regress(sid, issue.id, { passed: false, note: '合成回归失败，允许重新处理' });
  const [retry] = recovered.createTasks(sid, [issue.id]); assert.notEqual(retry.id, task.id);
  assert.equal(recovered.getSession(sid).issues[0].workStatus, '待处理');
  const retryClaim = recovered.claimTask(retry.id, '合成Agent丙'); recovered.reportTask(retry.id, { ...input, claimToken: retryClaim.claimToken });
  recovered.regress(sid, issue.id, { passed: true, note: '合成回归通过' }); assert.equal(recovered.getSession(sid).issues[0].workStatus, '已关闭');
  assert.throws(() => recovered.createTasks(sid, [issue.id]), /已关闭/);
});
test('路径越界、符号链接及摘要变化会阻止读取', () => {
  const { store, sid, evidence } = issueFixture();
  const e = store.state.sessions[sid].evidence[0], original = e.path;
  e.path = '../../package.json'; assert.throws(() => store.readEvidence(sid, evidence.id), /越界/); e.path = original;
  fs.writeFileSync(path.join(store.directory, original), '合成损坏文件'); assert.throws(() => store.readEvidence(sid, evidence.id), /摘要不匹配/);
});
test('删除录屏清理文件和全部引用，保存失败保留文件，截图不能误删', () => {
  const { store, sid, issue, evidence, directory } = issueFixture();
  const video = store.addEvidence(sid, { mimeType: 'video/webm', base64: Buffer.from('合成媒体').toString('base64') });
  store.updateIssue(sid, issue.id, { revision: 1, evidenceIds: [evidence.id, video.id] });
  store.updateIssue(sid, issue.id, { revision: 2, title: '含历史引用' });
  store.state.sessions[sid].observations[0].evidenceIds.push(video.id);
  const persist = store.persist.bind(store); store.persist = () => { throw new Error('合成写入失败'); };
  assert.throws(() => store.deleteMedia(sid, video.id), /写入失败/);
  assert.ok(fs.existsSync(path.join(directory, video.path))); assert.ok(store.getSession(sid).evidence.some(e => e.id === video.id));
  store.persist = persist; store.deleteMedia(sid, video.id);
  assert.ok(!fs.existsSync(path.join(directory, video.path))); assert.ok(!JSON.stringify(store.getSession(sid)).includes(video.id));
  assert.ok(!JSON.stringify(new Store(directory).getSession(sid)).includes(video.id));
  assert.throws(() => store.deleteMedia(sid, evidence.id), /只.*语音|只.*录像/);
});
test('删除中断后重启恢复仍引用的媒体，清理已删除媒体的暂存文件', () => {
  const {store,sid,directory}=fixture();
  const e=store.addEvidence(sid,{mimeType:'video/webm',base64:Buffer.from('合成中断媒体').toString('base64')});
  const file=path.join(directory,e.path);fs.renameSync(file,file+'.deleting');
  const recovered=new Store(directory);assert.ok(fs.existsSync(file));assert.ok(!fs.existsSync(file+'.deleting'));assert.equal(recovered.readEvidence(sid,e.id).bytes.toString(),'合成中断媒体');
  fs.renameSync(file,file+'.deleting');recovered.change(state=>{state.sessions[sid].evidence=[];return true;});
  new Store(directory);assert.ok(!fs.existsSync(file+'.deleting'));
});
test('损坏或文件已缺失的录屏仍可删除，但越界文件不会被删除', () => {
  const {store,sid,directory}=fixture();
  const e=store.addEvidence(sid,{mimeType:'video/webm',base64:Buffer.from('合成媒体').toString('base64')});
  fs.writeFileSync(path.join(directory,e.path),'损坏内容');assert.equal(store.deleteMedia(sid,e.id).deleted,true);
  const missing=store.addEvidence(sid,{mimeType:'audio/webm',base64:Buffer.from('合成语音').toString('base64')});fs.unlinkSync(path.join(directory,missing.path));assert.equal(store.deleteMedia(sid,missing.id).deleted,true);
  const outside=store.addEvidence(sid,{mimeType:'video/webm',base64:Buffer.from('合成媒体').toString('base64')});store.state.sessions[sid].evidence.find(v=>v.id===outside.id).path='../../package.json';assert.throws(()=>store.deleteMedia(sid,outside.id),/越界/);
});
