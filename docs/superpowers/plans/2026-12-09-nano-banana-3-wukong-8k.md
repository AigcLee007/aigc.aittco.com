# Nano Banana 3 Wukong 8K Route Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an 8K-only Wukong Gemini-native line under Nano banana 3 at 8 points per image.

**Architecture:** Keep the existing Nano banana 3 model and add a second route in runtime and production catalogs. Extend accepted size keys to `8k` through route normalization, frontend options, batch payloads, and server pricing/model selection.

**Tech Stack:** TypeScript/React catalog, JSON route catalogs, CommonJS route persistence/server, Vitest and Node tests.

---

### Task 1: Define the 8K route behavior with failing tests

**Files:**
- Test: `productionImageRouteConfig.test.cjs`
- Test: `src/config/imageModels.test.ts`
- Test: `server.image-jobs.test.cjs`

- [ ] **Step 1: Add catalog tests**

Assert both catalogs contain `gemini-nano-banana-3-wukong-8k`, with `8K线路`, `https://wukong.support`, Gemini-native generateContent, `Nanobanana3_wukong`, and only an `8k` size override at 8 points using upstream model `gemini-nano-banana-3`.

- [ ] **Step 2: Add size-option tests**

Assert the Nano banana 3 model options are `['1k', '2k', '4k', '8k']`, the Redseek route remains limited to `['1k', '2k', '4k']`, and Wukong exposes only `['8k']`.

- [ ] **Step 3: Add an HTTP integration assertion**

Submit an 8K request on Wukong. Assert the native endpoint contains `/models/gemini-nano-banana-3:generateContent`, `generationConfig.imageConfig.imageSize` equals `8K`, and exactly 8 points are charged.

- [ ] **Step 4: Run the tests to confirm the new expectations fail**

Run `npx vitest --run src/config/imageModels.test.ts` and `node --test productionImageRouteConfig.test.cjs server.image-jobs.test.cjs`.

### Task 2: Add Wukong route configuration

**Files:**
- Modify: `config/imageRoutes.json`
- Modify: `config/production-image-routes.json`

- [ ] **Step 1: Add matching Wukong route rows**

Add the route after the existing Nano banana 3 default route in each file. Use the shared model family, `gemini-native`, async mode, `https://wukong.support`, `/v1beta/models/{model}:generateContent`, upstream model `gemini-nano-banana-3`, key environment name `Nanobanana3_wukong`, and `sizeOverrides` containing only `8k` with price 8.

- [ ] **Step 2: Verify static route config tests**

Run `node --test productionImageRouteConfig.test.cjs` and confirm both catalogs agree.

### Task 3: Enable 8K across request and price handling

**Files:**
- Modify: `config/imageModels.json`
- Modify: `src/config/imageRoutes.ts`
- Modify: `imageRouteStore.cjs`
- Modify: `server.cjs`
- Test: `imageRouteStore.test.cjs`
- Test: `src/services/batchImageRequest.test.ts`

- [ ] **Step 1: Extend accepted size types and keys**

Add `8k` to `ImageRouteSizeKey`, both frontend and CommonJS size-key normalizers, the server route-size key parser, and task image-size normalization.

- [ ] **Step 2: Add 8K to Nano banana 3 model options**

Append `8k` to that model's `sizeOptions`. Keep its default size and selector price unchanged. Route-specific filtering must leave Redseek at 1K/2K/4K and expose only 8K for Wukong.

- [ ] **Step 3: Add normalization and batch request tests**

Assert the Wukong `8k` override survives route normalization and that batch Gemini requests use `imageSize: '8K'` with the route-selected upstream model.

- [ ] **Step 4: Run targeted tests**

Run `npx vitest --run src/config/imageModels.test.ts src/services/batchImageRequest.test.ts imageRouteStore.test.cjs`.

### Task 4: Verify and publish

**Files:**
- Verify: `Dockerfile`, `config/imageRoutes.json`, `config/production-image-routes.json`

- [ ] **Step 1: Run focused route and image-job tests**

Run `npx vitest --run src/config/imageModels.test.ts src/services/batchImageRequest.test.ts imageRouteStore.test.cjs` and `node --test productionImageRouteConfig.test.cjs server.image-jobs.test.cjs`.

- [ ] **Step 2: Build and check patch whitespace**

Run `npm run build` and `git diff --check`.

- [ ] **Step 3: Commit and push main**

Commit the implementation with `feat: add Nano banana 3 Wukong 8K route`, then run `git push origin main` and confirm `main` matches `origin/main`.
