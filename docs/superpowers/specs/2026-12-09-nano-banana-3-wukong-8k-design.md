# Nano Banana 3 Wukong 8K Route

## Goal

Add an 8K-only route under the existing Nano banana 3 model. Keep the model selector unchanged and retain the current Redseek route behavior.

## Route

- Route ID: `gemini-nano-banana-3-wukong-8k`
- Label and line: `8K线路`
- Model family: `gemini-nano-banana-3`
- Transport: `gemini-native`
- Mode: `async`
- Base URL: `https://wukong.support`
- Generate path: `/v1beta/models/{model}:generateContent`
- Upstream model: `gemini-nano-banana-3`
- API key environment variable: `Nanobanana3_wukong`
- Supported output size: `8k` only
- Output price: 8 points per image

## Behavior

The existing Nano banana 3 model exposes the new route alongside its current default route. Selecting the Wukong route restricts its size selector to 8K. The request sends `imageSize: "8K"` and uses the route's configured upstream model. The existing route continues to expose 1K, 2K, and 4K with its current size-specific models and prices.

The `8k` route-size key must survive static configuration normalization, managed route persistence, frontend route filtering and pricing, server-side size normalization, and Gemini native request construction.

## Verification

- Test both runtime and production route catalogs for the new route and its 8K-only price/model configuration.
- Test that the existing route remains limited to 1K, 2K, and 4K with unchanged overrides.
- Test that the 8K route sends the native Gemini 8K size and configured model, and charges 8 points.
- Test that route size normalization and persistence accept `8k`.
- Build the application and run the targeted route, request, and persistence tests.
