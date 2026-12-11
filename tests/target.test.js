import test from 'node:test';
import assert from 'node:assert/strict';
import { issueFixture } from './helpers.js';
import { handoffDocument } from '../server/export.js';
import { testResults } from '../mcp/results.js';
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
