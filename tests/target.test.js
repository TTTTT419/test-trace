import test from 'node:test';
import assert from 'node:assert/strict';
import { issueFixture } from './helpers.js';
import { handoffDocument } from '../server/export.js';
import { testResults } from '../mcp/results.js';
import { cleanTarget } from '../server/security.js';

test('只保留项目内的源码线索，丢弃无效路径且不阻塞截图保存', () => {
  const base = { tag: 'button', selector: '#save', boundary: 'dom', rect: { x: 0, y: 0, width: .1, height: .1 }, viewport: { width: 800, height: 600 }, scroll: { x: 0, y: 0 } };
  const hint = { file: 'src/views/Customer.vue', line: 42, column: 7 };
  assert.deepEqual(cleanTarget({ ...base, sourceHint: { ...hint, html: '不要保存' } }).sourceHint, hint);
  for (const file of ['/Users/user/src/App.tsx', '../src/App.tsx', 'src/../secret.ts', 'src/token=xyz.vue', 'file:///src/A.jsx', 'src/A.tsx?密钥', 'src/.env']) {
    assert.equal(cleanTarget({ ...base, sourceHint: { file, line: 42 } }).sourceHint, undefined);
  }
  const { store, sid, evidence } = issueFixture();
  const issue = store.markIssue(sid, { comment: '保存没有反馈', target: { ...base, sourceHint: hint }, evidenceIds: [evidence.id] });
  const view = testResults(store.getSession(sid), 0, 10);
  assert.deepEqual(view.issues.at(-1).observations[0].target.sourceHint, hint);
  assert.match(handoffDocument(store, sid, [issue.id]).markdown, /Customer\.vue:42:7/);
});
test('点选证据白名单、红框、交接与MCP贯通',()=>{
  const {store,sid,evidence}=issueFixture();
  const target={tag:'button',role:'button',name:'保存',selector:'#save',boundary:'dom',rect:{x:.1,y:.2,width:.3,height:.1},viewport:{width:1000,height:800},scroll:{x:0,y:100},value:'绝不保留',html:'不保留'};
  const issue=store.markIssue(sid,{comment:'修改按钮',evidenceIds:[evidence.id],target,intent:'change'});
  const s=store.getSession(sid),o=s.observations.at(-1);
  assert.equal(o.target.selector,'#save'); assert.equal(o.target.value,undefined); assert.equal(o.target.html,undefined);
  assert.equal(o.intent,'change'); assert.deepEqual(issue.annotations[evidence.id],[target.rect]);
  assert.match(handoffDocument(store,sid,[issue.id]).markdown,/#save/);
  assert.equal(testResults(s,0,50).issues.at(-1).observations[0].target.selector,'#save');
  assert.throws(()=>store.markIssue(sid,{comment:'无效',target:{...target,rect:{x:.9,y:0,width:.5,height:.1}}}),/坐标/);
});
