import { sql } from 'drizzle-orm';
import type { Tx } from './member-lock.js';

export const MEMBER_EVENTS = 'damail_member_events';
export type MemberEvent = 'recover' | 'protect';

/** 与账户变更一起提交，回滚时不会发送通知。载荷只包含操作类型和用户 ID。 */
export async function publishMemberEvent(tx: Tx, event: MemberEvent, userId: number) {
  await tx.execute(sql`SELECT pg_notify(${MEMBER_EVENTS}, ${`${event}:${userId}`})`);
}
