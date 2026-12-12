import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Browser, PASSWORD, setup, type Env } from './helpers.js';

let env: Env;
let browser: Browser;
let ai: typeof import('../src/services/ai.js');
const headers = { 'content-type': 'application/json', 'x-damail': '1' };

before(async () => {
  env = await setup();
  ai = await import('../src/services/ai.js');
  browser = new Browser(env.base);
  const login = await browser.request('/api/auth/login', {
    method: 'POST',
    headers,
    body: JSON.stringify({ username: env.users.alice.username, password: PASSWORD }),
  });
  assert.equal(login.status, 200);
});

after(async () => env?.close());

const main = { id: 'main', name: '主渠道', provider: 'openai', models: ['A', 'B'] };
const other = { id: 'other', name: '备用渠道', provider: 'openai-responses', models: ['C', 'D'] };
const initial = {
  enabled: true,
  channels: [main, other],
  channelId: main.id,
  model: 'A',
  effort: 'low',
  assistantModel: 'B',
  translateModel: 'A',
};

async function save(changes: Record<string, unknown> = {}, status = 200) {
  const res = await browser.request('/api/admin/ai', { method: 'PUT', headers, body: JSON.stringify({ ...initial, ...changes }) });
  assert.equal(res.status, status, await res.text());
  return ai.getAiSettings();
}

async function effectiveModels() {
  const configs = await Promise.all([ai.getAiConfig(), ai.getAssistantAiConfig(), ai.getTranslateAiConfig()]);
  return configs.map(({ channelId, model }) => [channelId, model]);
}

test('切换默认渠道时校正旧客户端提交的三个旧模型，助手选项与调用一致', async () => {
  await save();
  const saved = await save({ channelId: other.id });
  assert.equal(saved.model, 'C');
  assert.equal(saved.assistantModel, null);
  assert.equal(saved.translateModel, null);
  assert.deepEqual(await effectiveModels(), [['other', 'C'], ['other', 'C'], ['other', 'C']]);
  const res = await browser.request('/api/admin/assistant/models', { headers });
  assert.equal(res.status, 200);
  const options = (await res.json()) as { default: { channelId: string; model: string } };
  assert.equal(options.default.channelId, 'other');
  assert.equal(options.default.model, 'C');
});

test('固定在原默认渠道的助手保留原来生效的模型，翻译跟随新默认渠道', async () => {
  const pinned = { assistantChannelId: main.id, assistantModel: null };
  await save({ ...pinned, model: 'B' });
  await save({ ...pinned, channelId: other.id, model: 'D' });
  assert.deepEqual(await effectiveModels(), [['other', 'D'], ['main', 'B'], ['other', 'D']]);
});

test('编辑列表后保留手填名称和可用模型，助手临时选项不能继续使用已删除模型', async () => {
  await save({ assistantModel: 'custom', translateModel: 'B' });
  await save({ channels: [{ ...main, models: ['B'] }, other], assistantModel: 'custom', translateModel: 'B' });
  assert.deepEqual(await effectiveModels(), [['main', 'B'], ['main', 'custom'], ['main', 'B']]);
  assert.equal((await ai.getAssistantAiConfig({ channelId: 'main', model: 'A' })).model, 'custom');
  assert.equal((await ai.getAssistantAiConfig({ channelId: 'other', model: 'D' })).model, 'D');
});

test('删除独立渠道时助手和翻译回到默认渠道，保留手填模型', async () => {
  const pinned = { assistantChannelId: 'other', assistantModel: 'C', translateChannelId: 'other', translateModel: 'custom' };
  await save(pinned);
  const saved = await save({ ...pinned, channels: [main] });
  assert.equal(saved.assistantChannelId, null);
  assert.equal(saved.translateChannelId, null);
  assert.deepEqual(await effectiveModels(), [['main', 'A'], ['main', 'A'], ['main', 'custom']]);
});

test('空列表不能沿用旧渠道模型，手填后可保存；独立渠道缺少模型时也不能借用默认模型', async () => {
  const channels = [main, { ...other, models: [] }];
  await save();
  await save({ channels, channelId: 'other' }, 400);
  await save({ channels, assistantChannelId: 'other', assistantModel: null }, 400);
  assert.equal((await ai.getAiConfig()).channelId, 'main');
  await save({ channels, channelId: 'other', model: 'custom' });
  assert.deepEqual(await effectiveModels(), [['other', 'custom'], ['other', 'custom'], ['other', 'custom']]);
});

test('删除默认渠道需要指定新的默认渠道，停用后可清空所有渠道', async () => {
  await save();
  await save({ channels: [other] }, 400);
  await save({ channels: [other], channelId: 'other' });
  assert.deepEqual(await effectiveModels(), [['other', 'C'], ['other', 'C'], ['other', 'C']]);
  const empty = await save({ enabled: false, channels: [], channelId: '', model: '', assistantModel: null, translateModel: null });
  assert.equal(empty.channelId, '');
  assert.equal(empty.model, '');
});
