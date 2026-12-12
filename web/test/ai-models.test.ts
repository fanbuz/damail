import assert from 'node:assert/strict';
import { test } from 'node:test';
import { channelModels, reconcileModels } from '../../shared/aiModels.mts';
import { updatePickedModels } from '../src/lib/aiModels.ts';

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

const main = { id: 'main', provider: 'openai', models: ['A', 'B'] };
const other = { id: 'other', provider: 'openai-responses', models: ['C', 'B'] };
const fields = {
  channelId: main.id,
  model: 'A',
  assistantChannelId: '',
  assistantModel: 'A',
  translateChannelId: '',
  translateModel: 'A',
};
const initial = { ...fields, channels: [main, other] };

test('切换默认渠道时清理助手和翻译的旧模型，让两者继续跟随默认模型', () => {
  const next = reconcileModels(initial, { ...initial, channelId: other.id });
  assert.deepEqual(next, { ...fields, channelId: 'other', model: 'C', assistantModel: '', translateModel: '' });
});

test('切换默认渠道保留两个列表共有的模型，显式指定旧渠道的用途仍留在旧渠道', () => {
  const prev = { ...initial, model: 'B', assistantChannelId: 'main', translateModel: 'B' };
  assert.deepEqual(reconcileModels(prev, { ...prev, channelId: other.id }), {
    ...fields, channelId: 'other', model: 'B', assistantChannelId: 'main', translateModel: 'B',
  });
});

test('助手固定在原默认渠道且模型留空时，保留原来生效的非首项模型', () => {
  const prev = { ...initial, model: 'B', assistantChannelId: 'main', assistantModel: '' };
  const next = reconcileModels(prev, { ...prev, channelId: other.id });
  assert.equal(next.assistantChannelId, 'main');
  assert.equal(next.assistantModel, 'B');
});

test('切换到未同步的兼容渠道清空三处旧值，手填名称跨渠道保留', () => {
  for (const provider of ['openai', 'openai-responses']) {
    const channels = [main, { ...other, provider, models: [] }];
    const prev = { ...initial, channels };
    assert.deepEqual(reconcileModels(prev, { ...prev, channelId: other.id }), {
      ...fields, channelId: 'other', model: '', assistantModel: '', translateModel: '',
    });
    const custom = { ...fields, model: 'custom', assistantModel: 'custom-chat', translateModel: 'custom-translate' };
    assert.deepEqual(reconcileModels({ ...custom, channels }, { ...custom, channels, channelId: other.id }), { ...custom, channelId: other.id });
  }
});

test('首次添加渠道和切换服务商时识别内置候选模型', () => {
  const builtin = { ...main, provider: 'anthropic', models: [] };
  const empty = { ...other, models: [] };
  const first = channelModels(builtin)[0];
  const prev = { ...initial, channels: [], channelId: '', model: first, assistantModel: '', translateModel: '' };
  assert.equal(reconcileModels(prev, { ...prev, channels: [empty], channelId: empty.id }).model, '');
  const next = reconcileModels(initial, { ...initial, channels: [builtin] });
  assert.equal(next.model, first);
  assert.equal(reconcileModels({ ...next, channels: [builtin] }, { ...next, channels: [{ ...empty, id: main.id }] }).model, '');
});

test('编辑列表只校正实际使用该渠道的模型，保留其他渠道的同名模型和空覆盖值', () => {
  const prev = { ...initial, assistantChannelId: 'other', assistantModel: 'B', translateModel: '', model: 'B' };
  const channels = [{ ...main, models: ['A'] }, other];
  assert.deepEqual(reconcileModels(prev, { ...prev, channels }), { ...fields, assistantChannelId: 'other', assistantModel: 'B', translateModel: '' });
  const edited = reconcileModels(prev, { ...prev, channels: [main, { ...other, models: ['C'] }] });
  assert.equal(edited.assistantModel, 'C');
  assert.equal(edited.model, 'B');
});

test('清空可用模型时清掉失效值，重新添加后只填充默认模型', () => {
  const channels = [{ ...main, models: [] }];
  const cleared = reconcileModels(initial, { ...initial, channels });
  assert.deepEqual(cleared, { ...fields, model: '', assistantModel: '', translateModel: '' });
  assert.deepEqual(reconcileModels({ ...cleared, channels }, { ...cleared, channels: [main] }), { ...cleared, model: 'A' });
});

test('切换助手和翻译的独立渠道时保留手填模型，失效模型只能从新渠道补选', () => {
  const prev = { ...initial, assistantModel: 'custom' };
  const next = reconcileModels(prev, { ...prev, assistantChannelId: 'other', translateChannelId: 'other' });
  assert.deepEqual(next, { ...fields, assistantChannelId: 'other', assistantModel: 'custom', translateChannelId: 'other', translateModel: 'C' });
  const follow = reconcileModels({ ...next, channels: initial.channels }, { ...initial, assistantModel: 'custom', translateModel: 'C' });
  assert.equal(follow.translateModel, '');
  assert.equal(follow.assistantModel, 'custom');
});

test('删除独立渠道时解除两处引用，保留手填模型和未受影响的默认模型', () => {
  const prev = { ...initial, assistantChannelId: 'other', assistantModel: 'C', translateChannelId: 'other', translateModel: 'custom' };
  assert.deepEqual(reconcileModels(prev, { ...prev, channels: [main] }), { ...fields, assistantModel: '', translateModel: 'custom' });
});

test('删除默认渠道时清空分析及跟随引用，保留独立渠道，重新选择后可补选模型', () => {
  const prev = { ...initial, assistantChannelId: 'main', translateChannelId: 'other', translateModel: 'C' };
  const channels = [other];
  const next = reconcileModels(prev, { ...prev, channels });
  assert.deepEqual(next, { ...fields, channelId: '', model: '', assistantModel: '', translateChannelId: 'other', translateModel: 'C' });
  assert.equal(reconcileModels({ ...next, channels }, { ...next, channels, channelId: 'other' }).model, 'C');
});
