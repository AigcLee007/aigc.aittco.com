const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { appendSizeOption } = require("./imageModelStore.cjs");

describe("image model size option migrations", () => {
  it("adds 8K once while preserving the existing Nano banana sizes", () => {
    const migrated = appendSizeOption('["1k","2k","4k"]', "8k");

    assert.deepEqual(JSON.parse(migrated), ["1k", "2k", "4k", "8k"]);
    assert.equal(appendSizeOption(migrated, "8k"), migrated);
  });

  it("does not rewrite a row that already contains the requested option", () => {
    const current = '["1k","8k"]';

    assert.equal(appendSizeOption(current, "8k"), current);
  });
});

describe("image model store schema seeding", () => {
  it("imports initial models once and migrates Seedream-5.5 once without overwriting managed rows", () => {
    const source = fs.readFileSync(path.join(__dirname, "imageModelStore.cjs"), "utf8");

    assert.ok(
      source.includes('catalogName: "image-models"') &&
        source.includes('countSql: "SELECT COUNT(*) AS total FROM image_models"'),
      "initial model defaults must remain protected by their one-time marker",
    );
    assert.ok(
      source.includes('catalogName: "image-models-seedream-5.5"') &&
        source.includes("WHERE model_id = 'seedream-5.5'"),
      "the new model must use an ID-specific one-time migration",
    );
    assert.ok(
      source.includes('getStaticModelDefaults("seedream-5.5")') &&
        source.includes('"INSERT IGNORE"') &&
        source.includes("insertImageModelRow(connection, row, nowDb, { ignoreConflict: true })"),
      "the migration must add only the new static model when it is absent",
    );
    assert.ok(
      source.includes('"nano-banana-3", "minimax-h3-image"') &&
        source.includes("catalogName: `image-models-${modelId}`") &&
        source.includes("WHERE model_id = '${modelId}'") &&
        source.includes("getStaticModelDefaults(modelId)"),
      "existing MySQL catalogs must receive Nano banana 3 through an ID-specific migration",
    );
    assert.ok(source.includes('"nano-banana-3"'), "the canonical Nano Banana 3 model must be seeded into existing MySQL catalogs");
    assert.ok(source.includes("image-models-nano-banana-3-canonical") && source.includes("gemini-nano-banana-3"));
    assert.ok(source.includes('["nano-banana", "nano-banana", nowDb, "nano-banana", "nano-banana-pro", "nano-banana-pro"]'), "the legacy Pro model must be reconciled with its configured route family");
  });
});
