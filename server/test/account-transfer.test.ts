import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { eq } from 'drizzle-orm';
import { Browser, obtainTokens, PASSWORD, setup, type Env } from './helpers.js';

let env: Env;
let admin: Browser;
let member: Browser;
const write = (method: string, body?: unknown) => ({
  method, headers: { 'x-damail': '1', 'content-type': 'application/json' }, body: JSON.stringify(body),
});
const transfer = (id: number) => `/api/admin/accounts/${id}/transfer`;
const user = (id: number) => `/api/admin/users/${id}`;
async function ok(res: Response) {
  const body = await res.json();
  assert.ok(res.ok, JSON.stringify(body));
  return body;
}
async function error(res: Response, status: number, code: string) {
  assert.equal(res.status, status);
  assert.equal((await res.json()).error, code);
}
before(async () => {
  env = await setup();
  admin = new Browser(env.base);
  member = new Browser(env.base);
  for (const [browser, username] of [[admin, 'alice'], [member, 'bob']] as const) {
    await ok(await browser.request('/api/auth/login', write('POST', { username, password: PASSWORD })));
  }
});
after(async () => { await env?.close(); });

test('仅管理员会话可查看交接清单和过户，校验目标及邮箱', async () => {
  const { users: { alice, bob }, accounts: { work } } = env;
  const path = transfer(work.id);
  const post = (toUserId: number) => write('POST', { toUserId });
  await error(await member.request(path, post(bob.id)), 403, 'admin_required');
  await error(await member.request(`${user(alice.id)}/accounts`), 403, 'admin_required');
  await error(await fetch(env.base + path, { ...post(bob.id), headers: { authorization: `Bearer ${env.apiKey.value}` } }), 401, 'unauthorized');
  assert.equal((await admin.request(path, write('POST'))).status, 400);
  await error(await admin.request(transfer(99999), post(bob.id)), 404, 'account_not_found');
  await error(await admin.request(path, post(alice.id)), 409, 'same_owner');
  await error(await admin.request(path, post(99999)), 404, 'target_user_not_found');
  const [disabled] = await env.db.insert(env.schema.users).values({ username: 'disabled', passwordHash: alice.passwordHash, disabledAt: new Date() }).returning();
  await error(await admin.request(path, post(disabled!.id)), 409, 'target_user_disabled');
  await ok(await admin.request(user(disabled!.id), write('DELETE')));
});

test('过户重映射标签、保留草稿和跟进，收窄规则和凭证，断开旧流并切换通知归属', async () => {
  const { db, schema: s, users: { alice, bob }, accounts: { work, home }, messages, drafts } = env;
  const path = `/api/v1/messages/${messages.work.id}`;
  const draft = `/api/v1/drafts/${drafts.web.id}`;
  const keyGet = (key: string) => fetch(env.base + path, { headers: { authorization: `Bearer ${key}` } });
  const addKey = async (accountIds: number[]) => (await ok(await admin.request('/api/admin/api-keys',
    write('POST', { name: 'key', scopes: ['read'], accountIds })))).key;
  const both = await addKey([work.id, home.id]);
  const only = await addKey([work.id]);
  const { resolveOAuthToken } = await import('../src/oauth/resource.js');
  const allToken = (await obtainTokens(env)).access_token!;
  const bothToken = (await obtainTokens(env, { mailboxes: [work.id, home.id] })).access_token!;
  const onlyToken = (await obtainTokens(env, { mailboxes: [work.id] })).access_token!;
  for (const key of [both, only, env.apiKey.value]) assert.equal((await keyGet(key)).status, 200);
  for (const token of [allToken, bothToken, onlyToken]) assert.ok((await resolveOAuthToken(token))!.scope.accountIds?.includes(work.id));
  const label = (userId: number, name: string) => ({ userId, i18n: { en: { name, description: 'description' } }, color: 'blue', source: 'manual' });
  const [first, second, existing] = await db.insert(s.labels).values([
    label(alice.id, 'Work'), label(alice.id, 'Review'), { ...label(bob.id, 'work'), color: 'green' },
  ]).returning();
  await db.insert(s.messageLabels).values([
    { messageId: messages.work.id, labelId: first!.id, source: 'manual' },
    { messageId: messages.work.id, labelId: second!.id, source: 'ai' },
    { messageId: messages.home.id, labelId: first!.id, source: 'manual' },
  ]);
  await db.insert(s.labelSuggestions).values({ userId: alice.id, runId: 'one', i18n: {}, color: 'blue', messageIds: [messages.work.id] });
  await db.insert(s.messageInsights).values({
    messageId: messages.work.id, category: 'work', priority: 'normal', summary: 'Review', model: 'test',
    extracted: { codes: [], amounts: [], dueDate: null, trackingNumbers: [], actionItems: [] },
  });
  await db.insert(s.followUps).values({ accountId: work.id, messageId: messages.work.messageId!, status: 'due' });
  await db.update(s.drafts).set({ status: 'pending' }).where(eq(s.drafts.id, drafts.web.id));
  await db.insert(s.rules).values([
    { userId: alice.id, name: 'one', accountIds: [work.id] }, { userId: alice.id, name: 'two', accountIds: [work.id, home.id] },
    { userId: alice.id, name: 'all' }, { userId: bob.id, name: 'recipient' },
  ]);
  const { encryptChannelConfig } = await import('../src/services/notify.js');
  for (const userId of [alice.id, bob.id]) await db.insert(s.channels).values({
    userId, name: 'notices', type: 'webhook', configEnc: encryptChannelConfig({ url: 'https://example.com/notice' }), events: ['account.transfer', 'account.error'],
  });
  assert.equal((await member.request(path)).status, 404);
  const abort = new AbortController();
  try {
    const stream = await admin.request('/api/v1/events', { signal: abort.signal });
    const reader = stream.body!.getReader();
    assert.match(Buffer.from((await reader.read()).value!).toString(), /event: ready/);
    const result = await ok(await admin.request(transfer(work.id), write('POST', { toUserId: bob.id })));
    assert.deepEqual(result, { id: work.id, email: work.email, userId: bob.id });
    const timeout = setTimeout(() => abort.abort(), 3000);
    try { assert.equal((await reader.read()).done, true); } finally { clearTimeout(timeout); }
  } finally { abort.abort(); }

  for (const url of [path, draft, path + '/raw']) assert.equal((await admin.request(url)).status, 404);
  const detail = await ok(await member.request(path));
  assert.equal(detail.subject, messages.work.subject);
  assert.equal(detail.followUp.status, 'due');
  assert.equal(detail.insight.summary, 'Review');
  const copies = await db.select().from(s.labels).where(eq(s.labels.userId, bob.id)).orderBy(s.labels.id);
  assert.equal(copies.length, 2);
  assert.deepEqual(detail.labels.map((l: { id: number }) => l.id).sort(), [existing!.id, copies[1]!.id].sort());
  assert.deepEqual(copies[1]!.i18n, second!.i18n);
  assert.equal(copies[1]!.color, second!.color);
  assert.equal(copies[0]!.color, 'green');
  assert.equal(await db.$count(s.labelSuggestions), 0);
  assert.equal((await ok(await admin.request(`/api/v1/messages/${messages.home.id}`))).labels[0].id, first!.id);
  assert.equal((await ok(await member.request(draft))).status, 'pending');
  assert.equal((await keyGet(both)).status, 404);
  assert.equal((await keyGet(only)).status, 401);
  assert.equal((await keyGet(env.apiKey.value)).status, 404);
  const keys = await db.select().from(s.apiKeys).orderBy(s.apiKeys.id);
  assert.deepEqual(keys.map((k) => k.accountIds), [null, [home.id], []]);
  assert.ok(keys[2]!.revokedAt && !keys[2]!.keyEnc);
  assert.equal(await resolveOAuthToken(onlyToken), null);
  for (const token of [bothToken, allToken]) assert.deepEqual((await resolveOAuthToken(token))!.scope.accountIds, [home.id]);
  const grants = await db.select().from(s.mcpAuthorizations).orderBy(s.mcpAuthorizations.id);
  assert.deepEqual(grants.map((g) => g.accountIds), [null, [home.id], []]);
  assert.ok(grants[2]!.revokedAt);
  assert.equal(await db.$count(s.oauthPayloads, eq(s.oauthPayloads.grantId, grants[2]!.grantId)), 0);
  const rules = await db.select().from(s.rules).orderBy(s.rules.id);
  assert.deepEqual(rules.map((r) => [r.accountIds, r.enabled]), [[[], false], [[home.id], true], [null, true], [null, true]]);
  assert.equal((await admin.request(`/api/v1/rules/${rules[0]!.id}`, write('PATCH', { enabled: true }))).status, 400);
  const { emitEvent } = await import('../src/services/notify.js');
  await emitEvent('account.error', { title: 'test', body: 'test', data: { accountId: work.id } });
  const notices = await db.select().from(s.jobs).where(eq(s.jobs.type, 'notify'));
  const recipients = (event: string) => notices.filter((n) => (n.payload.notice as { event: string }).event === event).map((n) => n.payload.userId).sort();
  assert.deepEqual(recipients('account.transfer'), [alice.id, bob.id]);
  assert.deepEqual(recipients('account.error'), [bob.id]);
  const log = await db.query.auditLogs.findFirst({ where: eq(s.auditLogs.action, 'account.transfer') });
  assert.equal(log!.actor, `user:${alice.id}`);
  assert.equal(log!.accountId, work.id);
  assert.deepEqual(log!.detail, { from: alice.id, to: bob.id, email: work.email });
});

test('管理员代办过户仍无法读信，已排队的邮件通知不再发送给原成员', async () => {
  const { db, schema: s, users: { bob }, accounts: { work }, messages } = env;
  const [recipient] = await db.insert(s.users).values({ username: 'charlie', passwordHash: bob.passwordHash }).returning();
  const browser = new Browser(env.base);
  await ok(await browser.request('/api/auth/login', write('POST', { username: 'charlie', password: PASSWORD })));
  const path = `/api/v1/messages/${messages.work.id}`;
  assert.equal((await admin.request(path)).status, 404);
  const { emitEvent } = await import('../src/services/notify.js');
  await emitEvent('account.error', { title: 'before', body: 'test', data: { accountId: work.id } });
  const notices = await db.select().from(s.jobs).where(eq(s.jobs.type, 'notify'));
  const queued = notices.find((row) => (row.payload.notice as { title: string }).title === 'before');
  assert.equal(queued!.payload.userId, bob.id);
  const result = await ok(await admin.request(transfer(work.id), write('POST', { toUserId: recipient!.id })));
  assert.deepEqual(result, { id: work.id, email: work.email, userId: recipient!.id });
  for (const denied of [admin, member]) assert.equal((await denied.request(path)).status, 404);
  assert.equal((await ok(await browser.request(path))).subject, messages.work.subject);

  // 只运行过户前的旧通知，投递前应跳过，不能尝试读取原渠道凭据。
  const { startJobs, stopJobs } = await import('../src/services/jobs.js');
  await db.update(s.jobs).set({ runAt: new Date(Date.now() + 60_000) });
  await db.update(s.jobs).set({ runAt: new Date() }).where(eq(s.jobs.id, queued!.id));
  await startJobs();
  try {
    const signal = AbortSignal.timeout(5000);
    for (;;) {
      const row = await db.query.jobs.findFirst({ where: eq(s.jobs.id, queued!.id) });
      if (row!.finishedAt) {
        assert.equal(row!.status, 'done');
        assert.ok(row!.result?.skipped);
        break;
      }
      await delay(30, undefined, { signal });
    }
  } finally { stopJobs(); }
  await ok(await admin.request(transfer(work.id), write('POST', { toUserId: bob.id })));
  await ok(await admin.request(user(recipient!.id), write('DELETE')));
});

test('删除前必须二选一，批量移交失败时保留原成员，成功时保留邮件和排队任务', async () => {
  const { db, schema: s, users: { alice, bob }, accounts: { work, home }, messages, drafts } = env;
  await ok(await admin.request(transfer(home.id), write('POST', { toUserId: bob.id })));
  const path = user(bob.id);
  const items = [work, home].map(({ id, email }) => ({ id, email }));
  assert.deepEqual(await ok(await admin.request(path + '/accounts')), { items });
  for (const choice of [undefined, { deleteAccounts: false }, { deleteAccounts: true, transferAccountsTo: alice.id }]) {
    const res = await admin.request(path, write('DELETE', choice));
    assert.equal(res.status, 409);
    assert.deepEqual(await res.json(), { error: 'member_has_accounts', accounts: items });
  }
  await error(await admin.request(path, write('DELETE', { transferAccountsTo: 99999 })), 404, 'target_user_not_found');
  assert.deepEqual(await ok(await admin.request(path + '/accounts')), { items });
  await db.insert(s.jobs).values({ type: 'process_message', payload: { messageId: messages.work.id, userId: bob.id } });
  await ok(await admin.request(path, write('DELETE', { transferAccountsTo: alice.id })));
  assert.equal(await db.$count(s.users, eq(s.users.id, bob.id)), 0);
  assert.equal((await ok(await admin.request('/api/auth/status'))).multiUser, false);
  assert.equal((await ok(await admin.request('/api/admin/channels'))).events['account.transfer'], undefined);
  for (const msg of [messages.work, messages.home]) {
    const detail = await ok(await admin.request(`/api/v1/messages/${msg.id}`));
    assert.equal(detail.subject, msg.subject);
    assert.ok(detail.labels.length);
  }
  assert.equal((await ok(await admin.request(`/api/v1/drafts/${drafts.web.id}`))).status, 'pending');
  assert.equal((await db.query.jobs.findFirst({ where: eq(s.jobs.type, 'process_message') }))!.payload.userId, alice.id);
});
