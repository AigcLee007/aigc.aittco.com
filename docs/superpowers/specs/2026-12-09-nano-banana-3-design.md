# Nano banana 3 Integration Design

## Goal

Add Nano banana 3 as the second image-model dropdown option with one default OneAPI route, size-specific upstream models, and size-specific point costs.

## User-Facing Behavior

- The image-model dropdown displays the new option as `Nano banana 3` in second position.
- The model offers 1K, 2K, and 4K sizes.
- Its only initial route is named `默认线路` and uses `https://oneapi.redseek.edu.kg`.
- The selected size determines both the upstream model and the point charge:

| Size | Upstream model | Points |
| --- | --- | ---: |
| 1K | `gemini-nano-banana-3` | 4 |
| 2K | `gemini-nano-banana-3-2k` | 4.5 |
| 4K | `gemini-nano-banana-3-4k` | 5 |

## Configuration Design

Use the existing image model catalog and route size overrides. The new model has its own model family and route family so route selection, admin configuration, and pricing remain isolated from existing Nano Banana models. The default route uses Gemini-native `generateContent` transport at `https://oneapi.redseek.edu.kg/v1beta/models/{model}:generateContent` and references the `Nanobanana3_redseek` environment variable for its key.

Add the new model and route to the development catalog in `config/imageModels.json` and `config/imageRoutes.json`. Add the matching route to `config/production-image-routes.json`, which supplies the production route catalog. Document the environment variable name in the existing environment examples without adding a credential value.

Existing MySQL installations seed the image-model table only once. Register Nano banana 3 in the model store's per-model initialization migrations so an upgrade inserts the model only when that ID is missing. The route store already synchronizes missing static routes by route ID.

Set the model's sort order so it appears immediately after the existing first model, and shift any colliding active model ordering as needed to make the second position deterministic.

## Billing and Request Mapping

Define the route's size overrides as the source of truth for each upstream model and point cost. Existing route resolution and billing helpers already read size overrides, so no model-specific runtime branch is required. The route base model and cost should also have valid defaults for existing normalization and admin surfaces.

## Verification

- Catalog tests verify the label, size options, active state, and second dropdown position.
- Route tests verify the route family, label, base URL, key environment-variable name, each size-to-model mapping, and each size-to-cost mapping.
- Existing image route resolution and billing tests confirm the configured values flow through the normal request path.
- Run the focused Node and Vitest suites, then run a production build if focused checks pass.

## Constraints

- Preserve the current dirty worktree, including existing edits to catalog, route, server, and environment files.
- Add only the requested model and its first route. Do not add route failover or additional generation behavior.
