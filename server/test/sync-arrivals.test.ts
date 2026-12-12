import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { eq } from 'drizzle-orm';
import type { ImapFlow } from 'imapflow';
import { bus, type HubEvent } from '../src/lib/events.js';
import { setup, type Env } from './helpers.js';

let env: Env;
before(async () => { env = await setup(); });
after(() => env.close());

const source = () => 'From: sender@example.com\r\nDate: ' + new Date().toUTCString() + '\r\nSubject: Hello\r\n\r\nHello';
const jobs = (env: Env) => env.db.query.jobs.findMany({ where: eq(env.schema.jobs.type, 'process_message') });
type Arrival = Extract<HubEvent, { type: 'messages.new' }>;

test('IMAP 空收件箱的首封增量邮件同时提醒和自动化，UIDVALIDITY 重建不触发', async () => {
  const events: Arrival[] = [];
  const off = bus.subscribe((e) => { if (e.type === 'messages.new') events.push(e); });
  try {
    const { AccountWorker } = await import('../src/sync/account-worker.js');
    const worker = new AccountWorker(env.accounts.work.id);
    const { folders, messages } = env.schema;
    const folder = () => env.db.query.folders.findFirst({ where: eq(folders.accountId, worker.accountId) });
    await env.db.delete(messages).where(eq(messages.accountId, worker.accountId));
    const mailbox = { exists: 0, uidValidity: 1n };
    const client = {
      mailbox, capabilities: new Map(),
      getMailboxLock: async () => ({ release() {} }),
      search: async () => [1],
      fetchAll: async () => [{ uid: 1, source: Buffer.from(source()) }],
    } as unknown as ImapFlow;
    const sync = async () => worker['syncFolder'](client, (await folder())!, false);
    await sync();
    assert.equal((await folder())!.lastUid, 0);
    mailbox.exists = 1;
    await sync();
    assert.equal(events[0]?.inbox?.count, 1);
    assert.deepEqual((await jobs(env)).map(j => j.payload.messageId), [events[0]!.inbox!.messages[0]!.id]);
    mailbox.uidValidity++;
    await sync();
    assert.equal(events.length, 2);
    assert.equal(events[1]!.inbox, undefined);
    assert.equal((await jobs(env)).length, 1);
  } finally {
    off();
    await env.db.delete(env.schema.jobs);
  }
});

test('Graph 410 后全部回溯页静默且不执行自动化，新游标恢复增量处理', async (t) => {
  const events: Arrival[] = [];
  const off = bus.subscribe((e) => { if (e.type === 'messages.new') events.push(e); });
  try {
    const { GraphWorker } = await import('../src/sync/graph-worker.js');
    const { encryptSecret } = await import('../src/lib/crypto.js');
    const { accounts, folders } = env.schema;
    const [account] = await env.db.update(accounts).set({
      authType: 'oauth2', protocol: 'graph', provider: 'outlook',
      secretEnc: encryptSecret(JSON.stringify({ accessToken: 'test', expiresAt: Date.now() + 3600000 })),
    }).where(eq(accounts.id, env.accounts.home.id)).returning();
    const worker = new GraphWorker(account!.id);
    const [folder] = await env.db.update(folders).set({ remoteId: 'inbox', deltaLink: '/expired' })
      .where(eq(folders.accountId, worker.accountId)).returning();
    t.mock.method(globalThis, 'fetch', async (url: string) => {
      if (url.endsWith('/expired')) return Response.json({}, { status: 410 });
      if (url.endsWith('/$value')) return new Response(source());
      if (url.includes('/messages/delta?')) return Response.json({ value: [{ id: 'old1' }], '@odata.nextLink': '/next' });
      if (url.endsWith('/next')) return Response.json({ value: [{ id: 'old2' }], '@odata.deltaLink': '/fresh' });
      assert.ok(url.endsWith('/fresh'));
      return Response.json({ value: [{ id: 'new' }], '@odata.deltaLink': '/later' });
    });
    await worker['syncFolder'](account!, folder!);
    assert.deepEqual(events.map(e => e.inbox), [undefined, undefined]);
    assert.equal((await jobs(env)).length, 0);
    const fresh = await env.db.query.folders.findFirst({ where: eq(folders.id, folder!.id) });
    assert.equal(fresh!.deltaLink, '/fresh');
    await worker['syncFolder'](account!, fresh!);
    assert.equal(events[2]?.inbox?.count, 1);
    assert.deepEqual((await jobs(env)).map(j => j.payload.messageId), [events[2]!.inbox!.messages[0]!.id]);
  } finally {
    off();
    await env.db.delete(env.schema.jobs);
  }
});
