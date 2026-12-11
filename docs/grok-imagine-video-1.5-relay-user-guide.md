# Grok Imagine Video 1.5 中转站 API 对接文档

本文档针对已经部署在 `https://vip.aittco.com` 的 OpenAI 兼容接口。

## 1. 基本信息

| 项目 | 值 |
|---|---|
| API Base URL | `https://vip.aittco.com` |
| 模型 | `grok-imagine-video-1.5` |
| 创建任务 | `POST /v1/videos` |
| 查询任务 | `GET /v1/videos/{video_id}` |
| 获取视频 | `GET /v1/videos/{video_id}/content` |
| 视频响应 | 异步任务 |
| 认证 | `Authorization: Bearer <你的中转站 Key>` |

不要在浏览器前端、公开仓库或客户端安装包中写入中转站 Key。建议只在服务端保存 Key。

## 2. 已确认支持的能力

本次用临时 Key 实测确认：

- 文生视频；
- JSON 请求中的 `data:image/...;base64,...` 图生视频；
- multipart 文件上传图生视频；
- `image.url` 使用 `https://` 图片地址（网关策略允许；本次临时 Key 在余额耗尽前优先完成了 data URI 和 multipart 实际生成）；
- `seconds` 为 1 到 15 的整数秒数；
- 比例已实测 `16:9`、`1:1`、`9:16`；配置中还允许 `4:3`、`3:4`、`3:2`、`2:3`，其余比例应在补充余额后再做生成验证；
- `480p` 和 `1080p` 已完成实测；配置中还允许 `720p`，但本次临时 Key 在完成 720p 生成前余额耗尽；
- 异步状态 `queued` → `in_progress` → `completed`；
- 完成响应中的 `video_url`；
- 视频内容接口支持 `GET`、`HEAD` 和 HTTP Range 下载。

本次成功生成的请求包括：15 秒文生视频、1 秒 JSON data URI 图生视频、1 秒 multipart 文件图生视频、1 秒 1080p 文生视频，以及带 `generate_audio: false` 的请求。中转站 Key 的余额在第五次成功生成后不足以预扣第六次请求，因此第六次在提交前返回余额不足；这不是上游模型错误。

## 3. 文生视频

### 请求

```bash
curl https://vip.aittco.com/v1/videos \
  -H "Authorization: Bearer <YOUR_API_KEY>" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "grok-imagine-video-1.5",
    "prompt": "A small orange fox walking through a sunlit meadow, cinematic motion",
    "seconds": "15",
    "aspect_ratio": "16:9",
    "resolution": "480p"
  }'
```

成功创建时返回类似：

```json
{
  "id": "task_xxx",
  "object": "video",
  "model": "grok-imagine-video-1.5",
  "status": "queued",
  "progress": 0,
  "created_at": 1791083801
}
```

`seconds` 建议使用字符串，取值为 `"1"` 到 `"15"`。当前插件也兼容内部的 `duration` 字段，但对外建议统一使用 OpenAI 视频接口的 `seconds`。

## 4. JSON data URI 图生视频

上游实际接受有效尺寸的图片 data URI。图片不能是 1×1 等过小图片；实测使用 64×64 PNG 成功。`image.url` 也可以使用 `https://` 地址；`http://` 会在网关校验阶段被拒绝。

```json
{
  "model": "grok-imagine-video-1.5",
  "prompt": "Animate this image with a gentle camera move",
  "seconds": "1",
  "aspect_ratio": "1:1",
  "resolution": "480p",
  "image": {
    "url": "data:image/png;base64,iVBORw0KGgoAAA..."
  }
}
```

要求：

- MIME 必须是 `image/*`，例如 `image/png` 或 `image/jpeg`；
- 图片宽度和高度至少为 8 像素，实际使用建议不小于 64×64；
- data URI 必须完整传递，不能截断或转义错误。

## 5. multipart 文件上传图生视频

使用 multipart 时，文件部分必须带正确的图片 MIME。下面的 curl 写法已实测成功：

```bash
curl https://vip.aittco.com/v1/videos \
  -H "Authorization: Bearer <YOUR_API_KEY>" \
  -F "model=grok-imagine-video-1.5" \
  -F "prompt=Animate the uploaded image" \
  -F "seconds=1" \
  -F "aspect_ratio=1:1" \
  -F "resolution=480p" \
  -F "input_reference=@./image.png;type=image/png"
```

可使用的文件字段名包括 `input_reference`、`image` 或 `first_frame`。推荐使用 `input_reference`，并显式写上 `;type=image/png` 或 `;type=image/jpeg`。

实测发现，某些 PowerShell `-Form` 调用会把 PNG 标成 `application/octet-stream`，中转站随后会返回“参考图 data URI 必须是 image/*”。遇到该错误时，请改用 curl 并显式指定 MIME。

## 6. 查询任务

```bash
curl https://vip.aittco.com/v1/videos/<VIDEO_ID> \
  -H "Authorization: Bearer <YOUR_API_KEY>"
```

处理中示例：

```json
{
  "id": "task_xxx",
  "object": "video",
  "model": "grok-imagine-video-1.5",
  "status": "in_progress",
  "progress": 1
}
```

完成示例：

```json
{
  "id": "task_xxx",
  "object": "video",
  "model": "grok-imagine-video-1.5",
  "status": "completed",
  "progress": 100,
  "video_url": "https://storage.deepwl.cn/video/...mp4"
}
```

客户端应持续轮询，直到 `status` 为 `completed`、`failed` 或 `expired`。建议轮询间隔 10 到 15 秒，不要在收到 `queued` 或 `in_progress` 时立即判定失败。

## 7. 获取或下载视频

```bash
curl -L \
  https://vip.aittco.com/v1/videos/<VIDEO_ID>/content \
  -H "Authorization: Bearer <YOUR_API_KEY>" \
  -o output.mp4
```

内容接口已实测：

- `HEAD` 返回 `200`；
- `Content-Type` 当前为 `application/octet-stream`，客户端不要强依赖 `video/mp4`；
- 支持 Range 请求，部分下载返回 `206` 和 `Content-Range`；
- 浏览器播放时优先使用 `/content` 代理地址，避免直接暴露上游存储地址。

## 8. 当前不支持的请求字段

以下字段已向中转站实际提交并确认会被上游拒绝为 `unknown field`：

| 字段 | 实测结果 |
|---|---|
| `reference_images` | 不支持，返回 unknown field |
| `last_frame` | 不支持，返回 unknown field |
| `keyframes` | 不支持，返回 unknown field |

因此当前可对外承诺的模式只有：

1. 文生视频；
2. 单图片图生视频。

参考生视频、首尾帧、关键帧和参考视频不能按当前中转协议使用。客户端应在调用前阻止这些字段，避免产生无效任务。

## 9. `generate_audio` 的限制

网关可以接收 `generate_audio` 字段，但当前上传的插件不会把它转发给 Mouxihub。实测带 `generate_audio: false` 的请求可以创建并完成，但该字段不能作为关闭音频的保证。

如果业务必须控制音频开关，需要先让上游中转接口明确支持该字段，并同步更新插件的请求转换逻辑。

## 10. 参数校验和错误

已实测的校验：

- `seconds=0` 或 `seconds=16`：拒绝，必须为 1 到 15；
- `aspect_ratio=5:4`：拒绝；
- `resolution=4k`：拒绝；
- 没有 `prompt` 且没有图片：拒绝；
- 图片 data URI 太小或 MIME 不正确：上游失败；
- 余额不足：网关在预扣阶段返回 HTTP 403，不会创建上游任务。

失败响应可能被网关包装为：

```json
{
  "code": "fail_to_fetch_task",
  "message": "上游错误详情",
  "data": null
}
```

客户端应同时显示顶层 `message` 和嵌套的上游错误文本，并按任务状态处理失败，不要把所有 400 都当成轮询失败。

## 11. 最小客户端轮询示例

```js
const headers = {
  Authorization: `Bearer ${process.env.RELAY_API_KEY}`,
  'Content-Type': 'application/json',
};

const create = await fetch('https://vip.aittco.com/v1/videos', {
  method: 'POST',
  headers,
  body: JSON.stringify({
    model: 'grok-imagine-video-1.5',
    prompt: 'A fox walking through a meadow',
    seconds: '8',
    aspect_ratio: '16:9',
    resolution: '480p',
  }),
});

const task = await create.json();

for (;;) {
  await new Promise((resolve) => setTimeout(resolve, 15000));
  const response = await fetch(
    `https://vip.aittco.com/v1/videos/${encodeURIComponent(task.id)}`,
    { headers: { Authorization: headers.Authorization } },
  );
  const current = await response.json();

  if (current.status === 'completed') {
    console.log(current.video_url);
    break;
  }
  if (['failed', 'expired'].includes(current.status)) {
    throw new Error(JSON.stringify(current));
  }
}
```

## 12. 对接前检查清单

- 使用中转站自己的 API Key，不使用 Mouxihub 上游 Key；
- 请求模型名严格为 `grok-imagine-video-1.5`；
- 时长使用字符串 `seconds`，范围 1–15；
- 比例只使用已配置的比例；
- 分辨率只使用 `480p`、`720p`、`1080p`；
- 图像 data URI 使用 `image/*` MIME 且尺寸至少 8×8；
- multipart 文件显式指定图片 MIME；
- 只实现文生视频和单图片图生视频；
- 轮询直到终态，再读取 `video_url` 或 `/content`；
- 不把 API Key 写入前端代码、日志或仓库。
