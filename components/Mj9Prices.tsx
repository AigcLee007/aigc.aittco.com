import React from 'react';

const actions = [
  ['hd', 'HD 生成 / 组'], ['extract', '单图提取 / 张'],
  ['subtle', '4K 保真放大'], ['creative', '4K 创意放大'],
  ['variation', '普通变体'], ['low_variation', '弱变体'],
  ['high_variation', '强变体'], ['reroll', '重新生成'],
];

export function Mj9Prices({ prices = {}, onChange }: {
  prices?: Record<string, number>;
  onChange: (value: Record<string, number>) => void;
}) {
  return <fieldset className="col-span-full rounded-xl border border-white/10 p-3 text-xs text-gray-300">
    <legend>Midjourney V9 独立计费（点 / 次）</legend>
    <p>上方默认点数为标准生成每组价格。下列项目填 0 即关闭，HD 价格为整组总价。</p>
    <div className="my-3 grid grid-cols-2 gap-3 md:grid-cols-4">
      {actions.map(([id, label]) => <label key={id}>{label}
        <input type="number" min="0" max="99999999" step="0.1" placeholder="关闭"
          className="mt-1 block h-9 w-full rounded-lg border border-white/10 bg-black/25 px-2 text-white"
          value={prices[id] ?? ''} onChange={e => {
            const next = { ...prices };
            if (e.target.value) next[id] = Math.round(Math.max(0, Number(e.target.value)) * 10) / 10;
            else delete next[id];
            onChange(next);
          }} />
      </label>)}
    </div>
    一键 4K 按提取和放大两步计费。已提取过的图片只收放大费用。
  </fieldset>;
}
