import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { exportSession, handoffDocument } from '../server/export.js';
import { issueFixture } from './helpers.js';
test('问题包编号一致、包含实际引用附件并校验摘要，选择范围有效', () => {
  const { store, sid, issue, evidence } = issueFixture();
  const other = store.markIssue(sid, { comment: '不选中的合成问题' });
  const result = exportSession(store, sid, [issue.id]); const files = new Map(result.files);
  assert.ok(files.has('summary.md') && files.has(`issues/${issue.id}.md`) && files.has('session.json'));
  const structured = JSON.parse(files.get('session.json'));
  assert.equal(structured.issues.length, 1); assert.equal(structured.issues[0].id, issue.id);
  assert.ok(files.get('summary.md').includes(issue.id)); assert.ok(!files.get('session.json').includes(other.id));
  assert.ok(files.has(structured.evidence[0].path)); assert.equal(structured.evidence[0].id, evidence.id);
  assert.equal(result.bytes.readUInt32LE(), 0x04034b50);
  const zipPath = path.join(store.directory, '验证问题包.zip'); fs.writeFileSync(zipPath, result.bytes);
  fs.unlinkSync(path.join(store.directory, evidence.path)); assert.throws(() => exportSession(store, sid, [issue.id]), /缺少证据/);
  assert.throws(() => exportSession(store, sid, ['其他会话编号']), /其他会话/);
});
test('交接文档自动嵌入截图、框选和备注，转义恶意内容且省略空字段', () => {
  const { store, sid, issue, evidence } = issueFixture();
  store.updateIssue(sid, issue.id, { revision: 1, actual: '<script>恶意内容</script> 保存无反馈' });
  store.annotate(sid, issue.id, { evidenceId: evidence.id, rects: [{ x: 0.1, y: 0.2, width: 0.4, height: 0.3 }] });
  const result = handoffDocument(store, sid);
  assert.ok(result.html.includes('data:image/png;base64,')); assert.ok(result.html.includes('<rect '));
  assert.ok(result.html.includes('&lt;script&gt;')); assert.ok(!result.html.includes('<script>恶意内容'));
  assert.ok(result.markdown.includes('保存无反馈')); assert.ok(!result.markdown.includes('待补充'));
  assert.ok(!result.html.includes(store.state.token));
  const files = new Map(exportSession(store, sid, [issue.id]).files); assert.ok(files.has('交接文档.html')); assert.ok(files.has('交接文档.md'));
});

test('交接文档保留问题现场时间、补图备注和附近操作证据', () => {
  const { store, sid, issue, evidence } = issueFixture(), start = Date.parse(store.getSession(sid).session.startedAt);
  store.appendEvents(sid, [{ clientId: '点击保存', type: 'click', occurredAt: new Date(start + 3000).toISOString(), data: { label: '保存客户' } }]);
  store.markIssue(sid, { issueId: issue.id, comment: '补图观察：错误提示', evidenceIds: [evidence.id], offsetMs: 5000 });
  const result = handoffDocument(store, sid);
  assert.ok(result.html.includes('补图观察：错误提示')); assert.ok(result.markdown.includes('补图观察：错误提示'));
  assert.ok(result.html.includes('保存客户')); assert.ok(result.markdown.includes('保存客户'));
  assert.ok(result.html.includes('00:05')); assert.ok(result.markdown.includes('00:05'));
});
