import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { testDirectory } from './helpers.js';
import { locate } from '../skills/test-trace/scripts/locate.mjs';

test('点选定位优先精确属性，区分 Vue 和 React 重名按钮，忽略外部路径', () => {
  const directory = testDirectory(), root = join(directory, '站点');
  mkdirSync(join(root, 'src'), { recursive: true });
  const put = (file, line) => writeFileSync(join(root, 'src', file), line);
  put('Customer.vue', '<template>\n  <button id="save" @click="submit">保存</button>\n</template>');
  put('Order.tsx', 'export const Order = () => <button data-testid="commit">保存</button>');
  put('Other.tsx', '<div id="save-more">保存更多</div>');
  writeFileSync(join(directory, 'Private.tsx'), '<button id="save">保存</button>');
  symlinkSync(join(directory, 'Private.tsx'), join(root, 'src', 'Link.tsx'));
  const target = { boundary: 'dom', name: '保存', selector: '#save', sourceHint: { file: '../Private.tsx', line: 1 } };
  const vue = locate(root, target);
  assert.deepEqual(vue.map(x => [x.file, x.line]), [['src/Customer.vue', 2]]);
  const react = locate(root, { ...target, selector: '[data-testid="commit"]' });
  assert.equal(react[0].file, 'src/Order.tsx');
  assert.equal(locate(root, { ...target, selector: '', sourceHint: { file: 'src/Customer.vue', line: 2 } })[0].file, 'src/Customer.vue');
  assert.ok(locate(root, { ...target, selector: '' }).length >= 2);
  assert.deepEqual(locate(root, { ...target, boundary: 'iframe（仅外层框架）' }), []);
  assert.deepEqual(locate(root, { selector: '', name: '[未采集输入原文]' }), []);
});
