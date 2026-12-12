const identityKey = 'damail.session.user';

export function publishIdentity(userId: number | null) {
  try {
    localStorage.setItem(identityKey, String(userId));
  } catch {
    // 禁用存储时仍由服务端在每次连接时核对用户。
  }
  if (userId === null) window.dispatchEvent(new Event('damail:logout'));
}

/** 登录切换时同步中止连接、重试和通知。重连前查询当前身份，连接本身也绑定原用户。 */
export function openLiveSession(
  userId: number,
  desktop: boolean,
  listen: (es: EventSource, signal: AbortSignal, reconnect: boolean) => void,
  changed: () => void,
) {
  const controller = new AbortController();
  const { signal } = controller;
  let connection: AbortController | undefined;
  let source: EventSource | undefined;
  let retry: number | undefined;
  let retries = 0;
  let lastSeen = Date.now();
  const stop = () => {
    controller.abort();
    connection?.abort();
    source?.close();
    window.clearTimeout(retry);
    window.clearInterval(watchdog);
  };
  const reset = () => {
    stop();
    changed();
  };
  const schedule = () => {
    if (signal.aborted) return;
    connection?.abort();
    source?.close();
    source = undefined;
    window.clearTimeout(retry);
    retry = window.setTimeout(reconnect, Math.min(30_000, 1000 * 2 ** retries++));
  };
  const reconnect = async () => {
    try {
      const response = await fetch('/api/auth/status', { cache: 'no-store', signal });
      if (!response.ok) return schedule();
      const status = await response.json();
      if (signal.aborted) return;
      if (status.user?.id !== userId || status.mustChangePassword) return reset();
      connect();
    } catch {
      schedule();
    }
  };
  const seen = () => (lastSeen = Date.now());
  const connect = () => {
    seen();
    const es = new EventSource(`/api/v1/events?userId=${userId}${desktop ? '&inbox=1' : ''}`);
    source = es;
    connection = new AbortController();
    for (const type of ['ping', 'messages.new', 'messages.updated', 'account.status', 'followups.updated', 'drafts.updated']) {
      es.addEventListener(type, seen);
    }
    es.addEventListener('ready', () => { seen(); retries = 0; });
    // 关闭浏览器的自动重连，避免跳过身份检查。
    es.addEventListener('error', () => { if (source === es) schedule(); });
    listen(es, connection.signal, retries > 0);
  };
  // 服务端每 25 秒发一次 ping，代理可能没有转发断开。
  const watchdog = window.setInterval(() => {
    if (source && Date.now() - lastSeen > 60_000) schedule();
  }, 15_000);
  window.addEventListener('storage', (e) => {
    if (e.key === identityKey && e.newValue !== String(userId)) reset();
  }, { signal });
  window.addEventListener('damail:logout', stop, { signal });
  connect();
  return stop;
}
