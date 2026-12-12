/** 搜索只改变可见范围，逐项勾选和批量操作都只改动指定的模型。 */
export function updatePickedModels(picked: string[], targets: string[], checked: boolean) {
  const next = new Set(picked);
  for (const model of targets) {
    if (checked) next.add(model);
    else next.delete(model);
  }
  return [...next];
}

export type ModelFields = {
  channelId: string;
  model: string;
  // 渠道为空时跟随默认渠道，模型也为空时跟随默认模型。
  assistantChannelId: string;
  assistantModel?: string;
  translateChannelId: string;
  translateModel?: string;
};

/** 只替换从当前渠道移除的模型，保留手填的模型名和跟随默认模型的空值。 */
export function modelChangesForChannel(values: ModelFields, id: string, previous: string[], next: string[]) {
  const channels = {
    model: values.channelId,
    assistantModel: values.assistantChannelId || values.channelId,
    translateModel: values.translateChannelId || values.channelId,
  };
  const changes: Partial<ModelFields> = {};
  for (const field of ['model', 'assistantModel', 'translateModel'] as const) {
    if (channels[field] !== id) continue;
    const model = values[field]?.trim();
    if (!model && field !== 'model') continue;
    if (model && (!previous.includes(model) || next.includes(model))) continue;
    changes[field] = next[0] ?? '';
  }
  return changes;
}
