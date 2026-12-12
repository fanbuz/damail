import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { AuthContext } from '../auth/index.js';
import { accounts, apiKeys, mcpAuthorizations, users } from '../db/schema.js';
import type { Tx } from './member-lock.js';

export type MailboxGrant = {
  userId: number;
  accountIds: number[];
  apiKeyId?: number;
  authorizationId?: number;
};

export function mailboxGrant(auth: AuthContext): MailboxGrant {
  return {
    userId: auth.userId, accountIds: auth.scope.accountIds ?? [],
    ...(auth.kind === 'apiKey' ? { apiKeyId: auth.apiKeyId ?? 0 } : {}),
    ...(auth.kind === 'oauth' ? { authorizationId: auth.oauth?.authorizationId ?? 0 } : {}),
  };
}

/** 按固定顺序锁住目标邮箱，再与发起时的范围、当前凭证和当前归属取交集。 */
export async function lockGrantedAccounts(tx: Tx, grant: MailboxGrant, ids: number[], permission?: 'draft' | 'send' | 'organize') {
  const requested = new Set(grant.accountIds);
  const targets = [...new Set(ids)].filter((id) => requested.has(id));
  if (!targets.length) return [];
  const rows = await tx.select({ id: accounts.id }).from(accounts)
    .innerJoin(users, eq(users.id, accounts.userId))
    .where(and(eq(accounts.userId, grant.userId), isNull(users.disabledAt), inArray(accounts.id, targets)))
    .orderBy(accounts.id).for('share', { of: accounts });
  const owned = rows.map((r) => r.id);
  const table = grant.apiKeyId !== undefined ? apiKeys : mcpAuthorizations;
  const credentialId = grant.apiKeyId ?? grant.authorizationId;
  if (credentialId === undefined) return owned;
  const [credential] = await tx.select({ accountIds: table.accountIds, scopes: table.scopes }).from(table)
    .where(and(eq(table.id, credentialId), eq(table.userId, grant.userId), isNull(table.revokedAt))).for('share');
  if (!credential || (permission && !credential.scopes.includes(grant.apiKeyId !== undefined ? permission : `mail:${permission}`))) return [];
  return owned.filter((id) => credential.accountIds === null || credential.accountIds.includes(id));
}
