import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store } from '../server/store.js';
export function testDirectory() {
  const dir = path.resolve('.ai_outputs/test-runs', randomUUID()); fs.mkdirSync(dir, { recursive: true }); return dir;
}
export function fixture() {
  const directory = testDirectory(), store = new Store(directory), s = store.createSession({ title: '合成验证：客户流程', synthetic: true, site: 'https://example.test/?token=secret', repository: '/合成/仓库' });
  return { directory, store, sid: s.session.id };
}
export const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aHT8AAAAASUVORK5CYII=';
export function issueFixture() {
  const f = fixture(), evidence = f.store.addEvidence(f.sid, { mimeType: 'image/png', base64: png, clientId: '合成截图' });
  const issue = f.store.markIssue(f.sid, { comment: '合成观察：列表没有记录', evidenceIds: [evidence.id], clientId: '合成标记' }, true);
  return { ...f, evidence, issue };
}
