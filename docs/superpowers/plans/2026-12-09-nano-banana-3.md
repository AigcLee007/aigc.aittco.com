# Nano banana 3 Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add Nano banana 3 in the second image-model position with one OneAPI route and 1K/2K/4K upstream and point-cost mappings.

**Architecture:** Reuse the static image model catalog and route `sizeOverrides` consumed by existing model-name and billing helpers. Keep development and production route catalogs aligned and document the route key environment variable in both environment examples.

**Tech Stack:** JSON catalogs, TypeScript/Vitest, Node.js test runner.

---

### Task 1: Add catalog behavior coverage

**Files:**
- Modify: `src/config/imageModels.test.ts`
- Test: `src/config/imageModels.test.ts`

- [ ] **Step 1: Add the failing Nano banana 3 catalog test**

Add this test using the helpers already imported by the file:

```ts
describe('Nano banana 3 catalog', () => {
  it('places Nano banana 3 second and maps each size to its upstream model and point cost', () => {
    const model = getImageModelById('gemini-nano-banana-3');
    const route = getImageRoutesByModelFamily('gemini-nano-banana-3')[0];

    expect(getImageModelOptions()[1].id).toBe('gemini-nano-banana-3');
    expect(model.label).toBe('Nano banana 3');
    expect(getImageModelSizeOptions(model.id)).toEqual(['1k', '2k', '4k']);
    expect(route).toMatchObject({
      id: 'gemini-nano-banana-3-default',
      label: '默认线路',
      line: '默认线路',
      modelFamily: 'gemini-nano-banana-3',
      baseUrl: 'https://oneapi.redseek.edu.kg',
      apiKeyEnv: 'Nanobanana3_redseek',
      transport: 'openai-image',
      mode: 'async',
    });

    for (const [size, upstreamModel, points] of [
      ['1k', 'gemini-nano-banana-3', 4],
      ['2k', 'gemini-nano-banana-3-2k', 4.5],
      ['4k', 'gemini-nano-banana-3-4k', 5],
    ] as const) {
      expect(getImageModelNameForRoute({ imageModel: model.id, imageLine: '默认线路', imageSize: size })).toBe(upstreamModel);
      expect(getImageRoutePointCost(route, size)).toBe(points);
    }
  });
});
```

- [ ] **Step 2: Run the catalog test and confirm it fails for the missing model**

Run: `npx vitest --run src/config/imageModels.test.ts`

Expected: the new test fails because the Nano banana 3 model and route are absent.

### Task 2: Configure the model and routes

**Files:**
- Modify: `config/imageModels.json`
- Modify: `config/imageRoutes.json`
- Modify: `config/production-image-routes.json`
- Modify: `imageModelStore.cjs`
- Modify: `docs/superpowers/specs/2026-12-09-nano-banana-3-design.md`
- Modify: `scripts/replace-production-image-routes.cjs`
- Modify: `.env.example`
- Modify: `.env.bt.example`
- Test: `productionImageRouteConfig.test.cjs`
- Test: `src/config/imageModels.test.ts`
- Test: `imageModelStore.test.cjs`

- [ ] **Step 1: Add production route assertions**

In `productionImageRouteConfig.test.cjs`, update the production route count from 35 to 36 and family count from 8 to 9. Add `gemini-nano-banana-3` to the sorted expected family list. Add this test:

```js
test("Nano banana 3 uses the OneAPI route with size-specific models and costs", () => {
  const routes = [
    catalog.routes.find((route) => route.id === "gemini-nano-banana-3-default"),
    runtimeCatalog.routes.find((route) => route.id === "gemini-nano-banana-3-default"),
  ];

  for (const route of routes) {
    assert.ok(route);
    assert.equal(route.label, "默认线路");
    assert.equal(route.line, "默认线路");
    assert.equal(route.modelFamily, "gemini-nano-banana-3");
    assert.equal(route.baseUrl, "https://oneapi.redseek.edu.kg");
    assert.equal(route.apiKeyEnv, "Nanobanana3_redseek");
    assert.equal(route.isDefaultRoute, true);
    assert.deepEqual(route.sizeOverrides, {
      "1k": { upstreamModel: "gemini-nano-banana-3", pointCost: 4 },
      "2k": { upstreamModel: "gemini-nano-banana-3-2k", pointCost: 4.5 },
      "4k": { upstreamModel: "gemini-nano-banana-3-4k", pointCost: 5 },
    });
  }
});
```

- [ ] **Step 2: Run the production route test and confirm it fails for the missing route**

Run: `node --test productionImageRouteConfig.test.cjs`

Expected: the updated count or route assertions fail because the production and runtime routes are absent.

Also extend `imageModelStore.test.cjs` to assert that `gemini-nano-banana-3` is added to the existing MySQL catalog through the model store's ID-specific `initializeCatalogOnce` migration. Run `npx vitest --run imageModelStore.test.cjs` and confirm it fails because the migration marker is absent.

- [ ] **Step 3: Add the Nano banana 3 model entry**

Add this model object to `config/imageModels.json` immediately after Nano Banana Pro:

```json
{
  "id": "gemini-nano-banana-3",
  "label": "Nano banana 3",
  "description": "Gemini Nano banana 3 image generation",
  "modelFamily": "gemini-nano-banana-3",
  "routeFamily": "gemini-nano-banana-3",
  "requestModel": "gemini-nano-banana-3",
  "selectorCost": 4.5,
  "iconKind": "banana",
  "panelLayout": "nano-banana",
  "sizeBehavior": "passthrough",
  "defaultSize": "2k",
  "sizeOptions": ["1k", "2k", "4k"],
  "extraAspectRatios": [],
  "showSizeSelector": true,
  "supportsCustomRatio": true,
  "isActive": true,
  "isDefaultModel": false,
  "sortOrder": 1
}
```

Move the existing Nano Banana 2 and Nano Banana 2-Lite sort orders to `2` and `3` so Nano banana 3 deterministically occupies the second position.

- [ ] **Step 4: Add the runtime and production OneAPI route entries**

Add this identical route object to `config/imageRoutes.json` and `config/production-image-routes.json`:

```json
{
  "id": "gemini-nano-banana-3-default",
  "label": "默认线路",
  "description": "",
  "modelFamily": "gemini-nano-banana-3",
  "line": "默认线路",
  "transport": "gemini-native",
  "mode": "async",
  "baseUrl": "https://oneapi.redseek.edu.kg",
  "generatePath": "/v1beta/models/{model}:generateContent",
  "taskPath": "/v1/images/tasks/{taskId}",
  "editPath": "/v1/images/edits?async=true",
  "upstreamModel": "gemini-nano-banana-3",
  "apiKeyEnv": "Nanobanana3_redseek",
  "pointCost": 4,
  "sizeOverrides": {
    "1k": { "upstreamModel": "gemini-nano-banana-3", "pointCost": 4 },
    "2k": { "upstreamModel": "gemini-nano-banana-3-2k", "pointCost": 4.5 },
    "4k": { "upstreamModel": "gemini-nano-banana-3-4k", "pointCost": 5 }
  },
  "sortOrder": 0,
  "isDefaultRoute": true
}
```

Update `REQUIRED_ROUTE_COUNT` in `scripts/replace-production-image-routes.cjs` from `35` to `36` because the production catalog validation deliberately enforces its exact route inventory size.

Add `gemini-nano-banana-3` to the ID-specific model migrations in `imageModelStore.cjs`. This inserts only the missing model into existing MySQL installations and leaves administrator-managed models untouched.

- [ ] **Step 5: Add the environment variable placeholder**

Add `Nanobanana3_redseek` with a placeholder value to both `.env.example` and `.env.bt.example`. Do not add an actual credential.

- [ ] **Step 6: Run focused tests**

Run: `npx vitest --run src/config/imageModels.test.ts`

Run: `node --test productionImageRouteConfig.test.cjs`

Expected: both commands exit with code 0.

### Task 3: Verify and integrate

**Files:**
- Verify: all files above

- [ ] **Step 1: Run route and catalog integration tests**

Run: `node --test imageRouteResolution.test.cjs productionImageRouteConfig.test.cjs`

Run: `npx vitest --run src/config/imageModels.test.ts src/config/imageModels.catalog.test.ts`

Run: `npx vitest --run imageModelStore.test.cjs`

Expected: both commands exit with code 0.

- [ ] **Step 2: Run production build**

Run: `npm run build`

Expected: Vite exits with code 0.

- [ ] **Step 3: Commit the feature branch**

Stage only the model/route catalogs, environment examples, the focused tests, and the two Nano banana 3 documentation files. Commit with `feat: add Nano banana 3 image model`.

- [ ] **Step 4: Merge and push to main**

Fast-forward the local `main` worktree to the fetched `origin/main`, merge `codex/nano-banana-3` into `main`, rerun the focused tests and production build on the merged result, then push `main` to `origin`.

- [ ] **Step 5: Report server update commands**

Provide the repository update command and the required server environment-variable assignment `Nanobanana3_redseek=<real key>`, then state the service restart command based on the repository's deployment guide.
