# Image Upscale 插件 1.0.4 安装与计费

面向 `https://vip.aittco.com`（New API v1.0.0-rc.41）。插件对接 fal.ai 的两个放大模型，结果直接使用 fal 的文件地址，保留 5 小时。

## 交付文件

| 文件 | 用途 |
| --- | --- |
| `plugin.js` | 上传到「任务插件」的插件本体 |
| `billing-expressions.json` | 两个模型的计费表达式（对应 `<插件key>::<模型>`） |
| `*.expression.txt` | 同样的表达式，逐个复制到表达式编辑器用 |
| `plugin.test.cjs` | 本地测试，`node --test newapi-plugins/image-upscale/plugin.test.cjs` |

## 模型与价格

| 模型 | 后台模型名 | fal 模型 | 计价 | 用量字段 |
| --- | --- | --- | --- | --- |
| 标准高清 | `upscale-standard` | `fal-ai/seedvr/upscale/image` | 0.03 元 / 百万像素 | `output_mp` |
| 商用 · 创意 | `upscale-creative` | `bria/upscale/creative` | 0.7 元 / 张 | `image_count` |

表达式金额按本站已核对的 `usd_exchange_rate = 1` 填写（表达式数值即人民币）。**如果当前汇率设置不是 1，要把单价除以换算系数后再填**，否则价格会错。积分按 `1 元 = 12.5 积分` 换算：0.7 元 = 8.75 积分。

### seedvr 的预扣与结算

插件拿不到上传图片的尺寸，所以 `upscale-standard` 提交时按上限 **100 百万像素**预扣（3 元），任务完成后按 fal 返回的 `image.width × image.height` 结算，多扣的退回。

- 余额不足 3 元的账户提交 `upscale-standard` 会被拒绝，即使实际只需要几分钱。这是预扣方式决定的，请在用户文档里说明。
- 如果 fal 没有返回宽高，保留预扣的 3 元，不会按猜测少扣。**上线后先小额跑一次，核对结算金额。**
- 实际金额参考：1024×1024 约 0.03 元，2048×2048 约 0.13 元，4096×4096 约 0.50 元，8192×8192 约 2.01 元。

## 安装步骤

1. 备份当前任务插件和价格配置。
2. 「任务插件」→「上传插件」，选择 `plugin.js`。确认名称 `Image Upscale`、标识 `image-upscale`、版本 `1.0.0`，按提示启用。
3. 新建渠道，类型选 **Task Plugin（61）**，绑定插件 `image-upscale`：
   - Base URL：`https://queue.fal.run`
   - 密钥：你的 fal Key（只填 Key 本身，不要带 `Key ` 前缀）
   - 模型：`upscale-standard,upscale-creative`
4. 在每个模型的价格设置里选择提供方 `Image Upscale`，开启「为此提供方单独设置价格」，切到表达式编辑，粘贴对应的 `*.expression.txt`，保存。
5. 用测试令牌各调一次，核对扣费和日志。

## 调用方式

两种协议都支持，参数相同。

### 一次调用直接拿图（同步）

```bash
curl https://vip.aittco.com/v1/images/edits \
  -H "Authorization: Bearer $KEY" \
  -F model=upscale-standard \
  -F image=@input.png \
  -F upscale_factor=4 \
  -F output_format=jpg
```

### 提交后查询（防止连接中断丢图）

```bash
curl https://vip.aittco.com/v1/videos \
  -H "Authorization: Bearer $KEY" \
  -F model=upscale-standard \
  -F input_reference=@input.png \
  -F upscale_factor=4

curl https://vip.aittco.com/v1/videos/$TASK_ID -H "Authorization: Bearer $KEY"
```

状态为 `completed` 后，响应的 `data[0].url` 是图片地址。这个路径是借用视频协议交付图片，**请先上线实测**再对外承诺。

### 参数

| 参数 | `upscale-standard` | `upscale-creative` |
| --- | --- | --- |
| `image` | 必填 | 必填 |
| `upscale_factor` | 1–8，默认 2 | 固定 2 |
| `output_format` | `png` `jpg` `webp`，默认 `jpg` | 不支持 |

`image` 可以是 multipart 文件，也可以是 JSON 里的 `data:image/...;base64,...` 或 HTTPS 地址。

## 没有上架的模型

`bria/increase-resolution`（商用 · 保真）**没有上架**。实测 fal 对它返回 HTTP 422：`Could not fetch image_url: URL scheme 'data' is not allowed`，也就是它只收网络链接，不收 base64。插件的提交钩子只能发一个请求，没法先把图片传到 fal 存储，所以接不了。要上架需要本站当中转（新增一个对外接口，先上传到 fal 再调用）。

## 已测过什么

用测试 Key 在 `https://vip.aittco.com` 实测（256×256 输入，2 倍，`/v1/images/edits` 同步）：

| 模型 | 结果 | 实际扣费 |
| --- | --- | --- |
| `upscale-standard` | 成功，输出 512×512 | 0.0081 元 |
| `upscale-creative` | 成功，输出 512×512 | 0.7 元 |

## 已知限制（上线前必看）

这些是我没法在本地验证、需要你用真实 fal Key 试的地方。

1. **输入图片直接以 data URI 传给 fal。** 这两个模型实测可用，但大图可能偏慢，没有测过大图。
2. **5 小时保留期。** 用请求头 `X-Fal-Object-Lifecycle-Preference` 设置为 18000 秒。fal 没写明这个值有没有上限，也没写明默认保留期。
3. **结果地址属于 fal。** 本站不转存，也不是 newapi 转存。fal 删除文件后无法恢复。
4. **同步协议有上限。** 超过 `TASK_PLUGIN_PROTOCOL_TIMEOUT_SECONDS`（默认 600 秒）会返回 504，任务继续并结算，但这次响应拿不到图，需要走查询接口。
5. **`allowedHosts`** 里的 fal 文件域名是按常见域名写的，没有在你的环境里确认。如果下载结果时报 host 不允许，把实际域名加进去。
6. 创意模型输出上限约 1000 万像素，这个限制由 fal 执行，插件不提前检查，超限时任务会失败并退款。
7. **`/v1/videos`（提交后查询）这条路径没有测过**，借用视频协议交付图片，请先实测再对外承诺。

## 与本站网页版的关系

本站网页的「高清放大」仍然直接调用 fal，不经过 newapi，也不使用这个插件。两边价格独立：网页按金币，newapi 按你上面设置的人民币单价。
