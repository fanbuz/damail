import assert from 'node:assert/strict';
import { test } from 'node:test';
import { modelChangesForChannel, updatePickedModels } from '../src/lib/aiModels.ts';

test('搜索后勾选、取消和批量操作都保留隐藏的选择和原有顺序', () => {
  const picked = ['b', 'a'];
  const added = updatePickedModels(picked, ['c'], true);
  assert.deepEqual(added, ['b', 'a', 'c']);
  assert.deepEqual(updatePickedModels(added, ['c'], false), picked);
  const all = updatePickedModels(added, ['a', 'c', 'd'], true);
  assert.deepEqual(all, ['b', 'a', 'c', 'd']);
  assert.deepEqual(updatePickedModels(all, ['a', 'c', 'd'], false), ['b']);
  assert.deepEqual(picked, ['b', 'a']);
});

const fields = {
  channelId: 'main',
  model: 'A',
  assistantChannelId: '',
  assistantModel: 'A',
  translateChannelId: 'main',
  translateModel: 'A',
};

test('渠道从 A 改为仅 B，同步默认、跟随渠道的助手和显式指定渠道的翻译', () => {
  assert.deepEqual(modelChangesForChannel(fields, 'main', ['A'], ['B']), {
    model: 'B',
    assistantModel: 'B',
    translateModel: 'B',
  });
});

test('只调整受影响渠道，保留其他渠道的同名模型和跟随默认模型的空值', () => {
  const values = { ...fields, assistantChannelId: 'other', translateModel: '' };
  assert.deepEqual(modelChangesForChannel(values, 'main', ['A'], ['B']), { model: 'B' });
  assert.deepEqual(modelChangesForChannel(values, 'other', ['A'], ['C']), { assistantModel: 'C' });
});

test('保留仍可用的模型和手填名称，已移除的模型改用列表首项', () => {
  const values = { ...fields, assistantModel: 'custom', translateModel: 'C' };
  assert.deepEqual(modelChangesForChannel(values, 'main', ['A', 'C'], ['B', 'A']), { translateModel: 'B' });
});

test('清空可用模型时清掉失效值，重新添加后填充默认模型', () => {
  const cleared = modelChangesForChannel(fields, 'main', ['A'], []);
  assert.deepEqual(cleared, { model: '', assistantModel: '', translateModel: '' });
  assert.deepEqual(modelChangesForChannel({ ...fields, ...cleared }, 'main', [], ['B']), { model: 'B' });
});
