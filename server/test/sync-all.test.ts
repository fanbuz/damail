/**
 * 全部邮箱立即同步：校验网页会话鉴权与 CSRF 头、仅触发已启用邮箱、不与单邮箱同步路由冲突，并记录审计日志。
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { asc, eq } from 'drizzle-orm';
import auditMessages from '../src/i18n/messages/audit.js';
import { Browser, PASSWORD, setup, type Env } from './helpers.js';

let env: Env;
let web: Browser;
let syncEngine: typeof import('../src/sync/engine.js').syncEngine;

type AuditRow = {
  id: number;
  actor: string;
  action: string;
  target: string | null;
  source: string | null;
  status: number | null;
};

async function waitAudit(pred: (r: AuditRow) => boolean, label: string): Promise<AuditRow> {
  for (let i = 0; i < 50; i++) {
    const list = (await env.db.select().from(env.schema.auditLogs).orderBy(asc(env.schema.auditLogs.id))) as AuditRow[];
    const hit = list.find(pred);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`没有等到审计记录：${label}`);
}

before(async () => {
  env = await setup();
  ({ syncEngine } = await import('../src/sync/engine.js'));
  web = new Browser(env.base);
  const res = await web.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'alice', password: PASSWORD }),
  });
  assert.equal(res.status, 200);
});

after(async () => {
  await env?.close();
});

describe('POST /api/admin/accounts/sync', () => {
  test('需要网页登录态和 x-damail 头，不接受匿名或 API Key', async () => {
    const anon = await fetch(`${env.base}/api/admin/accounts/sync`, {
      method: 'POST',
      headers: { 'x-damail': '1' },
    });
    assert.equal(anon.status, 401);

    const apiKey = await fetch(`${env.base}/api/admin/accounts/sync`, {
      method: 'POST',
      headers: { authorization: `Bearer ${env.apiKey.value}`, 'x-damail': '1' },
    });
    assert.equal(apiKey.status, 401);

    const noCsrf = await web.request('/api/admin/accounts/sync', { method: 'POST' });
    assert.equal(noCsrf.status, 403);
  });

  test('仅触发已启用邮箱，不与单邮箱同步冲突，并写入审计日志', async () => {
    const called: number[] = [];
    const origSyncNow = syncEngine.syncNow.bind(syncEngine);
    syncEngine.syncNow = (id: number) => {
      called.push(id);
    };
    try {
      // 初始种子数据两个邮箱都禁用
      const r0 = await web.request('/api/admin/accounts/sync', { method: 'POST', headers: { 'x-damail': '1' } });
      assert.equal(r0.status, 200);
      assert.deepEqual(await r0.json(), { ok: true, count: 0 });
      assert.deepEqual(called, []);

      // 启用其中一个邮箱
      await env.db.update(env.schema.accounts).set({ enabled: true }).where(eq(env.schema.accounts.id, env.accounts.work.id));
      const r1 = await web.request('/api/admin/accounts/sync', { method: 'POST', headers: { 'x-damail': '1' } });
      assert.equal(r1.status, 200);
      assert.deepEqual(await r1.json(), { ok: true, count: 1 });
      assert.deepEqual(called, [env.accounts.work.id]);

      // 启用全部邮箱
      called.length = 0;
      await env.db.update(env.schema.accounts).set({ enabled: true }).where(eq(env.schema.accounts.id, env.accounts.home.id));
      const r2 = await web.request('/api/admin/accounts/sync', { method: 'POST', headers: { 'x-damail': '1' } });
      assert.equal(r2.status, 200);
      assert.deepEqual(await r2.json(), { ok: true, count: 2 });
      assert.deepEqual(
        [...called].sort((a, b) => a - b),
        [env.accounts.work.id, env.accounts.home.id].sort((a, b) => a - b),
      );

      // 单邮箱同步路由仍然正常工作
      called.length = 0;
      const single = await web.request(`/api/admin/accounts/${env.accounts.home.id}/sync`, {
        method: 'POST',
        headers: { 'x-damail': '1' },
      });
      assert.equal(single.status, 200);
      assert.deepEqual(await single.json(), { ok: true });
      assert.deepEqual(called, [env.accounts.home.id]);
    } finally {
      syncEngine.syncNow = origSyncNow;
    }

    const log = await waitAudit(
      (r) => r.action === 'POST /api/admin/accounts/sync' && r.actor === `user:${env.users.alice.id}`,
      'POST /api/admin/accounts/sync',
    );
    assert.equal(log.source, 'web');
    assert.equal(log.status, 200);
    assert.equal(log.target, '/api/admin/accounts/sync');
    assert.ok(auditMessages.zh.actions['POST /api/admin/accounts/sync']);
    assert.ok(auditMessages.en.actions['POST /api/admin/accounts/sync']);
  });
});
