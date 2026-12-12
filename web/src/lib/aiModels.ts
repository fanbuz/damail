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
