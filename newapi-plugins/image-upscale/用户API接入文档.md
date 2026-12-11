# 艾特智绘 图片高清放大 API 接入文档

本文说明如何通过本站 API 把一张图片放大到更高的分辨率。提供两个模型：

| 模型名称 | 特点 | 计价 |
| --- | --- | --- |
| `upscale-standard` | 标准高清。忠实还原，细节不乱改，适合大多数图片，可放大 1 到 8 倍 | 按输出尺寸：**0.03 元 / 百万像素** |
| `upscale-creative` | 商用 · 创意。重新生成纹理和细节，画面更锐利，会改动原图细节；固定放大 2 倍 | 按张：**0.7 元 / 张** |

## 1. 服务地址与鉴权

| 项目 | 值 |
| --- | --- |
| 服务地址 | `https://vip.aittco.com` |
| API 基础地址 | `https://vip.aittco.com/v1` |
| 鉴权方式 | `Authorization: Bearer 你的本站API密钥` |

使用前请确认：

- 你的密钥所属分组可以使用这两个模型，账户余额充足。
- 密钥只放在服务端，不要写进网页前端、公开仓库或客户端安装包。

如果客户端要求填写“基础地址”，填写 `https://vip.aittco.com/v1`；自己拼接接口时不要重复添加 `/v1`。

## 2. 两种调用方式

两种方式使用同一套参数、同一份价格，按需选择。

| | 方式一：一次调用拿图（同步） | 方式二：提交后查询（任务） |
| --- | --- | --- |
| 创建 | `POST /v1/images/edits` | `POST /v1/videos` |
| 查询 | 无需查询，响应里直接是图片 | `GET /v1/videos/{id}` |
| 下载 | 响应里的地址 | 响应里的地址，或 `GET /v1/videos/{id}/content` |
| 适合 | 图片不大、能等结果的程序 | 大图、网络不稳定、需要防止连接中断丢图 |
| 注意 | 请求会一直等到出图，最长约 600 秒；超时返回 504（见第 8 节） | 先拿任务编号，之后随时可以查询 |

> **方式二的接口路径是 `/v1/videos`，但交付的是图片。** 这是为了复用本站的任务机制，返回的 `object` 字段也是 `video`，请忽略这个名字，按本文的字段处理即可。

## 3. 请求参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `model` | string | 是 | `upscale-standard` 或 `upscale-creative` |
| `image` | file / string | 是 | 要放大的图片。方式一用 `image`；方式二用文件字段 `input_reference`（也可以用 JSON 的 `image`）。见第 4 节 |
| `upscale_factor` | number | 否 | 放大倍数。`upscale-standard`：1 到 8 的整数，默认 2；`upscale-creative`：固定 2 |
| `output_format` | string | 否 | 输出格式。`upscale-standard`：`png`、`jpg`、`webp`，默认 `jpg`；`upscale-creative` 不支持此参数 |
| `response_format` | string | 否 | 仅方式一。`url`（默认）返回图片地址；`b64_json` 额外返回 Base64 内容 |

不在表里的参数会被忽略。`upscale_factor` 超出范围、`output_format` 不被支持时会直接返回 400，**不会扣费**。

### 3.1 输出尺寸

`upscale-standard` 的输出尺寸约等于输入尺寸乘以 `upscale_factor`，**实际尺寸可能与乘积有几个像素的出入**。例如实测 1674×940 放大 4 倍，得到的是 6704×3760，而不是 6696×3760。计费按实际输出尺寸算，见第 6 节。

`upscale-creative` 固定放大 2 倍，输出上限约 1000 万像素。输入图过大时任务会失败，不会扣费。

## 4. 输入图片

| 项目 | 说明 |
| --- | --- |
| 提交方式 | multipart 文件上传（推荐）；或 JSON 里放 `data:image/...;base64,...` |
| 格式 | PNG、JPG、WebP |
| 大小 | 单张 30MB 以内 |
| 数量 | 每次请求 1 张 |

> 实测过 PNG 输入；JPG、WebP 输入我没有在本站实测，请以你的实际调用结果为准。

## 5. 快速开始

以下命令使用 Bash 语法。先设置密钥：

```bash
export KEY="你的本站API密钥"
```

### 5.1 同步：上传文件，拿到图片地址

```bash
curl https://vip.aittco.com/v1/images/edits \
  -H "Authorization: Bearer $KEY" \
  -F model=upscale-standard \
  -F image=@input.png \
  -F upscale_factor=4 \
  -F output_format=jpg
```

成功响应：

```json
{
  "created": 1793105668,
  "data": [
    { "url": "https://v3b.fal.media/files/b/xxxx/yyyy.jpg" }
  ]
}
```

`data[0].url` 就是放大后的图片地址，**保留 5 小时**，请及时下载（见第 7 节）。

下载：

```bash
curl -L -o output.jpg "https://v3b.fal.media/files/b/xxxx/yyyy.jpg"
```

### 5.2 同步：用 JSON 提交 Base64 图片

```bash
B64=$(base64 -w0 input.png)   # macOS 请改为：base64 -i input.png
curl https://vip.aittco.com/v1/images/edits \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d "{\"model\":\"upscale-standard\",\"image\":\"data:image/png;base64,$B64\",\"upscale_factor\":2,\"output_format\":\"png\"}"
```

### 5.3 同步：直接拿 Base64 内容

```bash
curl https://vip.aittco.com/v1/images/edits \
  -H "Authorization: Bearer $KEY" \
  -F model=upscale-standard \
  -F image=@input.png \
  -F response_format=b64_json
```

响应的 `data[0]` 里同时有 `b64_json`（图片内容）和 `url`。

### 5.4 商用 · 创意（固定 2 倍）

```bash
curl https://vip.aittco.com/v1/images/edits \
  -H "Authorization: Bearer $KEY" \
  -F model=upscale-creative \
  -F image=@input.png
```

不需要也不要传 `upscale_factor` 之外的倍数；传 2 以外的值会返回 400。

### 5.5 任务方式：提交、查询、取图

提交：

```bash
curl https://vip.aittco.com/v1/videos \
  -H "Authorization: Bearer $KEY" \
  -F model=upscale-standard \
  -F input_reference=@input.png \
  -F upscale_factor=4
```

响应：

```json
{
  "id": "task_t8JjRNuqjXhiXQGuSlFQtLJYgC3dl7dw",
  "object": "video",
  "model": "upscale-standard",
  "status": "queued",
  "progress": 0,
  "created_at": 1793118260
}
```

保存 `id`。查询（建议每 5 到 10 秒一次）：

```bash
curl https://vip.aittco.com/v1/videos/task_t8JjRNuqjXhiXQGuSlFQtLJYgC3dl7dw \
  -H "Authorization: Bearer $KEY"
```

完成后的响应：

```json
{
  "id": "task_t8JjRNuqjXhiXQGuSlFQtLJYgC3dl7dw",
  "object": "video",
  "model": "upscale-standard",
  "status": "completed",
  "progress": 100,
  "created_at": 1793118260,
  "completed_at": 1793118311,
  "data": [
    { "url": "https://v3b.fal.media/files/b/xxxx/yyyy.jpg" }
  ]
}
```

也可以直接从本站下载成品（任务未完成时返回 400）：

```bash
curl -o output.jpg https://vip.aittco.com/v1/videos/task_t8JjRNuqjXhiXQGuSlFQtLJYgC3dl7dw/content \
  -H "Authorization: Bearer $KEY"
```

### 任务状态

| `status` | 含义 | 处理 |
| --- | --- | --- |
| `queued` | 排队中 | 继续查询 |
| `in_progress` | 处理中 | 继续查询 |
| `completed` | 完成 | 从 `data[0].url` 取图 |
| `failed` | 失败 | 响应里有 `error`；已扣费用会退回 |

`progress` 只是粗略进度（0、10、90、100 等），不要用它估算剩余时间。

## 6. 价格与扣费

### 6.1 价格

| 模型 | 单价 | 举例 |
| --- | --- | --- |
| `upscale-standard` | 0.03 元 / 百万像素（按**输出**尺寸，向上取整到 0.01 百万像素） | 512×512 约 0.0081 元；4096×4096 约 0.50 元；6704×3760 约 0.7563 元 |
| `upscale-creative` | 0.7 元 / 张 | 每次成功 0.7 元 |

积分按 `1 元 = 12.5 积分` 换算。实际扣费还会乘以你所在分组的倍率。

### 6.2 `upscale-standard` 会先预扣 3 元

因为提交时还不知道输出多大，`upscale-standard` 会先**预扣 3 元**（按 100 百万像素上限），出图后**按实际输出尺寸结算，多扣的退回**。

- 你的账户余额（或密钥额度）**至少要有 3 元**才能提交，否则会被拒绝，即使图片很小。错误信息类似：`token quota is not enough ... need quota: ¥3.000000`。
- 在“日志”里，每次调用会看到**两条记录**：一条“消耗”（预扣 3 元），一条“退款”（退回多扣的部分）。**实际费用 = 3 元 − 退款金额**。
- 两条记录的任务编号（`task_id`）相同，可以用它配对。

举例（4 倍放大，输出 6704×3760，约 25.21 百万像素）：

| 记录 | 金额 |
| --- | --- |
| 消耗（预扣） | 3.0000 元 |
| 退款 | 2.2437 元 |
| **实际费用** | **0.7563 元** |

### 6.3 失败与退款

- 参数错误（倍数、格式不支持，缺少图片等）在提交阶段就被拒绝，**不扣费**。
- 任务失败：已预扣的费用会退回。
- `upscale-creative` 没有预扣差额，成功扣 0.7 元，失败不扣。

## 7. 结果保留时间

放大后的图片**保存 5 小时**（已核对，返回的文件头里有过期时间）。过期后文件会被永久删除，无法恢复，**请在拿到地址后尽快下载保存**。

地址属于第三方文件服务，不是本站域名。下载时不需要携带你的 API 密钥。

## 8. 错误说明

错误响应格式：

```json
{
  "error": {
    "code": "",
    "message": "upscale-standard supports upscale_factor 1, 2, 3, 4, 5, 6, 7, 8",
    "type": "new_api_error"
  }
}
```

| HTTP | 常见原因 | 处理 |
| --- | --- | --- |
| 400 | 参数不合法，如倍数、格式不支持；缺少 `image`；任务未完成就请求 `/content` | 按 `message` 修正后重试 |
| 400 | `image_generation_failed`，后面跟着“放大服务没有返回图片…” | 放大失败，已扣费用会退回；可换一张图或稍后重试 |
| 401 | `Invalid token`，密钥无效、已禁用或已过期 | 检查密钥 |
| 403 | `pre_consume_token_quota_failed`，余额不足（`upscale-standard` 需要至少 3 元） | 充值或提高密钥额度 |
| 503 | `model_not_found`：当前分组下没有这个模型，或模型名拼错 | 检查 `model` 和分组权限 |
| 504 | 同步请求等待超时（约 600 秒） | 任务仍会继续并结算；请改用方式二，或用任务编号查询 |

**同步请求超时怎么办：** 如果你经常处理很大的图，或网络不稳定，建议直接用方式二（`/v1/videos`）。它先返回任务编号，之后随时可以查询，不会因为连接中断而丢失结果。

## 9. 已测过与未验证

本文的示例命令在本站实际调用过，包括：

- `upscale-standard`：256×256 放大 2 倍，1674×940 放大 4 倍，Multipart 与 JSON Base64 两种提交，`response_format=b64_json`。
- `upscale-creative`：256×256 放大 2 倍，同步与任务方式。
- 任务方式的提交、查询、`/content` 下载，以及未完成时 `/content` 返回 400。
- 参数错误、模型名拼错、没有密钥的各类错误。

下面这些**没有验证**，请以实际调用为准：

- JPG、WebP 输入。
- 8K 级别（约 67 百万像素）的输出，耗时和稳定性。
- 同步请求超过 600 秒时的实际表现。
- 失败任务的退款流程（只测过成功任务的预扣与结算）。

## 10. Python 完整示例

同步方式，保存到本地：

```python
import base64
import requests

BASE = "https://vip.aittco.com/v1"
KEY = "你的本站API密钥"
HEADERS = {"Authorization": f"Bearer {KEY}"}


def upscale(path: str, out_path: str, model: str = "upscale-standard", factor: int = 2) -> None:
    with open(path, "rb") as f:
        data = {"model": model}
        if model == "upscale-standard":
            data["upscale_factor"] = str(factor)
            data["output_format"] = "jpg"
        resp = requests.post(
            f"{BASE}/images/edits",
            headers=HEADERS,
            data=data,
            files={"image": f},
            timeout=620,
        )
    resp.raise_for_status()
    url = resp.json()["data"][0]["url"]
    image = requests.get(url, timeout=120)
    image.raise_for_status()
    with open(out_path, "wb") as f:
        f.write(image.content)


upscale("input.png", "output.jpg", factor=4)
```

任务方式，适合大图（提交、轮询、下载）：

```python
import time
import requests

BASE = "https://vip.aittco.com/v1"
KEY = "你的本站API密钥"
HEADERS = {"Authorization": f"Bearer {KEY}"}


def upscale_task(path: str, out_path: str, factor: int = 4) -> None:
    with open(path, "rb") as f:
        resp = requests.post(
            f"{BASE}/videos",
            headers=HEADERS,
            data={"model": "upscale-standard", "upscale_factor": str(factor)},
            files={"input_reference": f},
            timeout=60,
        )
    resp.raise_for_status()
    task_id = resp.json()["id"]

    while True:
        task = requests.get(f"{BASE}/videos/{task_id}", headers=HEADERS, timeout=30).json()
        if task["status"] == "completed":
            url = task["data"][0]["url"]
            break
        if task["status"] == "failed":
            raise RuntimeError(f"放大失败：{task.get('error')}")
        time.sleep(8)

    image = requests.get(url, timeout=120)
    image.raise_for_status()
    with open(out_path, "wb") as f:
        f.write(image.content)


upscale_task("input.png", "output.jpg", factor=4)
```

## 11. 常见问题

**为什么我账户里明明有钱，却提示余额不足？**
`upscale-standard` 提交时要先预扣 3 元，余额低于 3 元（或密钥额度不足 3 元）就会被拒绝。出图后会按实际尺寸结算，多扣的会退回。

**日志里为什么有两条记录？**
一条是预扣，一条是退款。实际费用是两者之差，用任务编号可以把它们配成一对。

**两个模型怎么选？**
想保持原图细节、只要更高分辨率，选 `upscale-standard`。想要更锐利、可以接受细节被重新生成，选 `upscale-creative`。

**为什么输出尺寸和我算的差几个像素？**
放大服务会对输出尺寸做微调（实测过一次宽度多了 8 像素），原因没有公开。计费以实际输出为准。

**图片地址打不开了？**
结果只保留 5 小时。过期后无法恢复，需要重新放大。

**放大后的图片太大怎么办？**
`upscale-standard` 可选 `output_format`。PNG 无损但文件最大；JPG、WebP 文件小得多（同一张图实测 WebP 比 JPG 更小，具体取决于画面内容）。大图建议用 JPG 或 WebP。
