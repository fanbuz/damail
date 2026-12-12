type Channel = { id: string; provider: string; models: string[] };

type Selection = {
  channels: Channel[];
  channelId: string;
  model: string;
  assistantChannelId: string | null;
  assistantModel?: string | null;
  translateChannelId: string | null;
  translateModel?: string | null;
};

// 尚未同步时，只有 Anthropic 渠道提供内置候选模型。
export const DEFAULT_MODEL = 'claude-opus-5-5';
const CLAUDE_MODELS = [DEFAULT_MODEL, 'claude-sonnet-5-5', 'claude-haiku-5-5'];

export function channelModels(ch?: Channel) {
  return ch?.models.length ? ch.models : ch?.provider === 'anthropic' ? CLAUDE_MODELS : [];
}

/** 按变更前后各用途实际使用的渠道校正模型。旧列表之外的名称视为手填，不能仅因新列表里没有就丢弃。 */
export function reconcileModels(previous: Selection, next: Selection) {
  const find = (id: string | null) => next.channels.find((ch) => ch.id === id);
  const main = find(next.channelId);

  function keep(model: string | null | undefined, oldId: string | null, channel?: Channel) {
    const name = model?.trim();
    if (!name || channelModels(channel).includes(name)) return name || '';
    const old = previous.channels.find((ch) => ch.id === (oldId || previous.channelId));
    return channelModels(old).includes(name) ? '' : name;
  }

  function secondary(id: string | null, model: string | null | undefined, oldId: string | null) {
    const pinned = find(id);
    const channel = pinned ?? main;
    // 固定在原默认渠道且模型留空时，换默认渠道后仍保留原来实际使用的模型。
    const wasDefault = pinned && pinned.id === oldId && oldId === previous.channelId && pinned !== main;
    const kept = keep(model || (wasDefault ? previous.model : ''), oldId, channel);
    // 跟随默认渠道时清空失效的覆盖值。独立渠道只能从自己的列表中补选。
    const fallback = channel === main ? '' : (channelModels(channel)[0] ?? '');
    return { id: pinned?.id ?? '', model: kept || fallback };
  }

  const assistant = secondary(next.assistantChannelId, next.assistantModel, previous.assistantChannelId);
  const translate = secondary(next.translateChannelId, next.translateModel, previous.translateChannelId);
  // 首次添加渠道时，表单里预填的内置默认模型不算手填值。
  const prefilled = !previous.channels.length && previous.model === DEFAULT_MODEL && next.model === DEFAULT_MODEL;
  const model = prefilled && !channelModels(main).includes(DEFAULT_MODEL) ? '' : keep(next.model, previous.channelId, main);
  return {
    channelId: main?.id ?? '',
    model: model || channelModels(main)[0] || '',
    assistantChannelId: assistant.id,
    assistantModel: assistant.model,
    translateChannelId: translate.id,
    translateModel: translate.model,
  };
}
