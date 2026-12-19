const test = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const { buildPromptToolRequest, parsePromptImage, parsePromptOptions, parseReversePrompt } = require("./promptToolResponse.cjs");

const model = "gpt-6.3-astra";
const options = ["细节", "构图", "光色"].map(style => ({ style, prompt: style + "方案" }));
const message = text => ({ type: "message", role: "assistant", content: [{ type: "output_text", text }] });
const response = value => ({ status: "completed", output: [message(JSON.stringify(value))] });
const png = async () => (await sharp({ create: { width: 32, height: 20, channels: 3, background: "red" } }).png().toBuffer()).toString("base64");

test("Responses requests separate instructions from user input and distinguish video", () => {
  const image = buildPromptToolRequest(model, { prompt: "cat" });
  const video = buildPromptToolRequest(model, { prompt: "cat", type: "VIDEO" });
  assert.match(image.endpoint, /\/v1\/responses$/);
  assert.equal(image.body.model, model);
  assert.equal(image.body.store, false);
  assert.deepEqual(image.body.input[0].content, [{ type: "input_text", text: "cat" }]);
  assert.match(image.body.instructions, /单幅/);
  assert.match(video.body.instructions, /运镜/);
});

test("reverse detects raw PNG, preserves MIME and supplies dimensions", async () => {
  const data = await png();
  const image = await parsePromptImage(data);
  const { body } = buildPromptToolRequest(model, { image });
  assert.match(body.input[0].content[0].text, /32 × 20/);
  assert.deepEqual(body.input[0].content[1], { type: "input_image", detail: "high", image_url: "data:image/png;base64," + data });
  await assert.rejects(parsePromptImage("data:image/jpeg;base64," + data));
  await assert.rejects(parsePromptImage("data:image/svg+xml;base64,AAAA"));
  await assert.rejects(parsePromptImage("A".repeat(5600000)), /4MB/);
});

test("Responses ignores reasoning and commentary and joins final output parts", () => {
  const text = JSON.stringify({ options });
  const last = message(text.slice(0, 9));
  last.content.push({ type: "output_text", text: text.slice(9) });
  assert.deepEqual(parsePromptOptions({ output: [{ type: "reasoning" }, last, { ...message("ignore"), phase: "commentary" }] }), options);
});

test("incomplete, refused, malformed, missing and duplicate options fail", () => {
  assert.throws(() => parsePromptOptions({ ...response({ options }), status: "incomplete" }));
  assert.throws(() => parsePromptOptions({ output: [{ ...message(""), content: [{ type: "refusal" }] }] }), /拒绝/);
  for (const result of [{ output: [message("JSON")] }, response(options.slice(1)), response(Array(3).fill(options[0])), response({})]) {
    assert.throws(() => parsePromptOptions(result), /有效提示词方案/);
  }
});

test("reverse requires both plain text and valid structured details", () => {
  const jsonPrompt = {
    subject: "cat", coreDescription: "cat", scene: "room", composition: "center", camera: "wide",
    lighting: "soft", colorPalette: "blue", style: "photo", medium: "film", textureAndDetails: ["fur"],
    qualityModifiers: [], negativePrompt: "blur", englishPrompt: "a cat",
  };
  const result = { plainPrompt: "猫", jsonPrompt };
  assert.deepEqual(parseReversePrompt(response(result)), result);
  for (const value of [{ plainPrompt: "猫" }, { plainPrompt: {}, jsonPrompt }, { ...result, jsonPrompt: { ...jsonPrompt, qualityModifiers: "text" } }]) {
    assert.throws(() => parseReversePrompt(response(value)), /有效提示词结果/);
  }
});

test("legacy Gemini still joins final parts and rejects thought-only responses", () => {
  const req = buildPromptToolRequest("gemini-pro", { prompt: "cat" });
  assert.match(req.endpoint, /gemini-pro:generateContent$/);
  assert.equal(req.body.contents[0].parts[0].text, "cat");
  const parts = [{ text: "ignore", thought: true }];
  const data = { candidates: [{ content: { parts } }] };
  assert.throws(() => parsePromptOptions(data), /最终答案/);
  assert.throws(() => parseReversePrompt(data), /最终答案/);
  parts.push({ text: "```json\n" }, { text: JSON.stringify(options) + "\n```" });
  assert.deepEqual(parsePromptOptions(data), options);
});

test("authenticated routes refund invalid results and charge valid requests once", async t => {
  const fs = require("node:fs/promises");
  const path = require("node:path");
  const root = await fs.mkdtemp(path.join(require("node:os").tmpdir(), "prompt-tools-"));
  Object.assign(process.env, {
    MYSQL_URL: "", MYSQL_HOST: "", MYSQL_DATABASE: "", AUTH_STORE_FILE: path.join(root, "auth.json"),
    BILLING_FILE_PATH: path.join(root, "billing.json"), IMAGE_JOB_STORAGE_ROOT: root,
    PROMPT_TOOL_API_KEY: "test-key", PROMPT_TOOL_MODEL: model, PROMPT_TOOL_API_BASE_URL: "https://example.invalid/v1",
    PROMPT_OPTIMIZE_COST: "0.5", REVERSE_PROMPT_COST: "1",
  });
  const app = require("./server.cjs");
  const server = require("node:http").createServer(app);
  t.after(async () => {
    await app.imageJobService.stop();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(root, { recursive: true, force: true });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const auth = require("./authStore.cjs");
  const billing = require("./billingStore.cjs");
  const credentials = { email: "prompt@example.com", password: "test-password-1" };
  const { user } = await auth.registerWithPassword(credentials);
  const session = await auth.loginWithPassword(credentials);
  const { accountId } = await billing.ensureAccountForUser(user);
  await billing.rechargeAccount(accountId, 10);
  const balance = async () => (await billing.getAccountSummary(accountId)).points;
  const start = await balance();
  const post = t.mock.method(require("axios"), "post", async (url, body, config) => {
    assert.equal(url, "https://example.invalid/v1/responses");
    assert.equal(config.headers.Authorization, "Bearer test-key");
    return { data: response(body.input[0].content[0].text === "valid" ? { options } : { plainPrompt: "missing details" }) };
  });
  const send = (route, body) => fetch("http://127.0.0.1:" + server.address().port + "/api/" + route, {
    method: "POST", headers: { "content-type": "application/json", "x-auth-session": session.sessionToken },
    body: JSON.stringify(body),
  });
  assert.equal((await send("reverse-prompt", { image: "invalid" })).status, 400);
  assert.equal(post.mock.callCount(), 0);
  assert.equal((await send("reverse-prompt", { image: await png() })).status, 500);
  assert.equal((await send("optimize-prompt", { prompt: "invalid" })).status, 500);
  assert.equal(await balance(), start);
  assert.equal((await send("optimize-prompt", { prompt: "valid" })).status, 200);
  assert.equal(await balance(), start - 0.5);
  assert.equal(post.mock.callCount(), 3);
});
