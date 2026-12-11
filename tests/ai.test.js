import test from 'node:test';
import assert from 'node:assert/strict';
import { organizeSession, validateDrafts } from '../server/ai.js';
import { issueFixture } from './helpers.js';
test('无配置、无效内容、超时保持原始记录，草稿不覆盖人工字段', async () => {
  const { store, sid, issue, evidence } = issueFixture();
  const original = store.getSession(sid), config = { url: 'https://example.test/合成端点', model: '合成模型', key: '合成认证' };
  await assert.rejects(organizeSession(store, sid, {}), /尚未配置/);
  const draft = { issueId: issue.id, title: '合成AI草稿', actual: '合成实际', expected: '', expectedSource: '', steps: [], questions: ['待核实'], acceptanceCriteria: [], evidenceIds: [evidence.id] };
  assert.throws(() => validateDrafts({ issues: [{ ...draft, evidenceIds: ['不存在的证据'] }] }, original), /没有的证据/);
  await assert.rejects(organizeSession(store, sid, config, async () => new Response('{坏JSON')), /无效/);
  await assert.rejects(organizeSession(store, sid, config, async (_url, { signal }) => new Promise((resolve, reject) => { signal.addEventListener('abort', () => reject(new Error('已中止')), { once: true }); }), 5), /超时/);
  await organizeSession(store, sid, config, async (_url, options) => {
    assert.ok(!options.body.includes('base64')); return Response.json({ choices: [{ message: { content: JSON.stringify({ issues: [draft] }) } }] });
  });
  const after = store.getSession(sid); assert.deepEqual(after.issues, original.issues); assert.deepEqual(after.observations, original.observations); assert.equal(after.aiDrafts.length, 1);
});
