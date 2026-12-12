/** 调整显示顺序不应更换默认发件人，仍使用最早添加的邮箱。 */
export function defaultSenderId(accounts?: { id: number }[]) {
  return accounts?.length ? Math.min(...accounts.map((a) => a.id)) : undefined;
}

export function moveAccount<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const next = list.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}
