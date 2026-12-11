import 'fake-indexeddb/auto';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import imageModelCatalog from '../config/imageModels.json';
import imageRouteCatalog from '../config/imageRoutes.json';
import type { BatchGenerationRecord, BatchGenerationSettings } from '../src/services/batchGenerationTypes';
import { BatchWorkspace, type BatchWorkspaceController } from './BatchWorkspace';

const settings: BatchGenerationSettings = {
  modelId: 'nano-banana',
  routeId: 'route-a',
  aspectRatio: '1:1',
  imageSize: '1k',
  outputCount: 1,
  concurrency: 3,
  autoDownload: false,
};

const controllerFor = (batches: BatchGenerationRecord[] = []) => ({
  ownerId: 'owner-a',
  loading: false,
  batches,
  activeBatchId: null,
  createBatch: vi.fn(async () => 'new-batch'),
  replaceGroups: vi.fn(async () => {}),
  updateSettings: vi.fn(async () => {}),
  getBatchRoutes: vi.fn(() => []),
  getBatchSizes: vi.fn(() => ['1k']),
  startBatch: vi.fn(async () => {}),
  pauseBatch: vi.fn(async () => {}),
  retryTasks: vi.fn(async () => {}),
  duplicateBatch: vi.fn(async () => 'copy-batch'),
  deleteBatch: vi.fn(async () => {}),
}) satisfies BatchWorkspaceController;

const stubCatalogFetch = () => vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
  const url = String(input);
  const catalog = url.includes('/image-models/catalog') ? imageModelCatalog : imageRouteCatalog;
  return new Response(JSON.stringify(catalog), { status: 200 });
}));

afterEach(() => vi.unstubAllGlobals());

describe('batch workbench', () => {
  it('opens from the full-screen batch workspace and creates the selected generation mode', async () => {
    stubCatalogFetch();
    const controller = controllerFor();
    const onClose = vi.fn();
    render(<BatchWorkspace controller={controller} initialSettings={settings} onClose={onClose} onLocateNode={vi.fn()} />);

    expect(screen.getByRole('dialog', { name: '批量生图工作台' })).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '图生图批次' }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(controller.createBatch).toHaveBeenCalledWith('i2i', settings);
  });
});

it('offers Nano Banana 3 background, reasoning, and reference-layer settings', async () => {
  const route = {
    id: 'nano3-route', label: 'RouteK 特价', modelFamily: 'nano-banana-3', line: 'routek',
    transport: 'gemini-native', mode: 'sync', baseUrl: 'https://images.example.test', generatePath: '/generate',
    sizeOverrides: { '1k': { pointCost: 4 }, '2k': { pointCost: 4.5 }, '4k': { pointCost: 5 }, '8k': { pointCost: 8 } },
  } as any;
  const batch: BatchGenerationRecord = {
    id: 'batch-nano3', ownerId: 'owner-a', schemaVersion: 1, title: 'Layers', mode: 'i2i', status: 'draft',
    settings: { ...settings, modelId: 'nano-banana-3', routeId: route.id, imageSize: '4k' },
    groups: [{ id: 'group-a', prompt: 'product', referenceAssetIds: ['asset-a'], outputCount: 1, enabled: true }],
    tasks: [
      { id: 'task-a', groupId: 'group-a', prompt: 'product', referenceAssetIds: ['asset-a'], outputIndex: 0, requestId: 'request-a', status: 'pending' },
      { id: 'task-b', groupId: 'group-a', prompt: 'product', referenceAssetIds: ['asset-a'], outputIndex: 1, requestId: 'request-b', status: 'pending' },
    ],
    createdAt: 1, updatedAt: 1,
  };
  batch.settings.nanoBananaLayers = true;
  batch.settings.nanoBananaWebSearch = true;
  const controller = {
    ...controllerFor([batch]),
    getBatchRoutes: vi.fn(() => [route]),
    getBatchSizes: vi.fn(() => ['1k', '2k', '4k', '8k']),
  } satisfies BatchWorkspaceController;
  batch.settings.nanoBananaThinkingLevel = 'MINIMAL';
  stubCatalogFetch();

  render(<BatchWorkspace controller={controller} initialSettings={settings} onClose={vi.fn()} onLocateNode={vi.fn()} />);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  fireEvent.click(screen.getByText('模型与生成参数'));

  expect(screen.getAllByLabelText('背景模式').length).toBeGreaterThan(0);
  expect(screen.getAllByLabelText('网页搜索').length).toBeGreaterThan(0);
  expect(screen.getAllByLabelText('推理强度').length).toBeGreaterThan(0);
  expect((screen.getAllByLabelText('推理强度')[0] as HTMLSelectElement).value).toBe('MINIMAL');
  expect((screen.getAllByLabelText('分层输出')[0] as HTMLInputElement).disabled).toBe(false);
  expect(screen.getAllByText(/10 积分/)).toHaveLength(2);
});
