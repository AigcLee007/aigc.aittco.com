import React from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mocks = vi.hoisted(() => ({ nodes: [] as any[], update: vi.fn(), recover: vi.fn(), history: vi.fn() }));
vi.mock('../store/canvasStore', () => ({
  persistImageJobCredentials: vi.fn().mockResolvedValue(undefined),
  useCanvasStore: Object.assign((select: any) => select({ nodes: mocks.nodes }), {
    getState: () => ({ nodes: mocks.nodes, updateNode: mocks.update, addNode: (node: any) => mocks.nodes.push(node) }),
  }),
}));
vi.mock('../services/api', () => ({ checkTaskStatus: vi.fn(), checkVideoTaskStatus: vi.fn(), findAllUrlsInObject: vi.fn() }));
vi.mock('../context/ToastContext', () => ({ useToast: () => ({ error: vi.fn() }) }));
vi.mock('../services/accountIdentity', () => ({ getStoredAuthSessionToken: () => 'session', buildBillingIdentityHeaders: () => ({ 'X-Auth-Session': 'session' }) }));
vi.mock('../services/imageJobClient', () => ({ getImageJobOwner: vi.fn().mockResolvedValue('owner'), isTransientJobError: vi.fn(), queryImageJob: vi.fn() }));
vi.mock('../services/imageJobRequests', () => ({ listImageRequests: vi.fn().mockResolvedValue([]), removeImageRequest: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../services/canvasResultIdentity', () => ({ recoverCanvasResult: mocks.recover }));
vi.mock('../services/generationRecordService', () => ({ fetchGenerationRecords: mocks.history }));
vi.mock('../services/imageResultStore', () => ({ imageResultStore: {
  resultId: (owner: string, job: string, slot: number) => `result:v1:${owner}:${job}:${slot}`,
  getState: vi.fn().mockResolvedValue({ originalCached: false }),
} }));
import { useGlobalPolling } from './useGlobalPolling';
import { persistImageJobCredentials } from '../store/canvasStore';
import { checkTaskStatus } from '../services/api';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
beforeEach(() => {
  mocks.nodes = [{ id: 'node', type: 'IMAGE', loading: false, error: false, generationOwnerId: 'owner',
    taskId: 'job-old', generationResultIndex: 0, assetId: 'result:v1:owner:job-old:0' }];
  mocks.update.mockReset();
  mocks.update.mockImplementation((id, patch) => Object.assign(mocks.nodes.find(node => node.id === id), patch));
  mocks.recover.mockReset().mockResolvedValue({ id: 'result:v1:owner:job-old:0' });
  mocks.history.mockReset().mockResolvedValue({ records: [] });
  vi.mocked(checkTaskStatus).mockReset();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ jobs: [{
    task_id: 'job-old', status: 'succeeded', results: ['/api/image-job-assets/recovered.jpg'],
    preview_url: '/api/image-job-assets/preview.webp', storage_status: 'saved', completed_at: '2026-10-15T01:00:00.000Z',
  }] }) }));
});
type UpdateGeneration = Parameters<typeof useGlobalPolling>[1];
function Probe({ onUpdateGeneration }: { onUpdateGeneration?: UpdateGeneration }) {
  useGlobalPolling(undefined, onUpdateGeneration || vi.fn(), vi.fn()); return null;
}
function mount(onUpdateGeneration?: UpdateGeneration) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><Probe onUpdateGeneration={onUpdateGeneration} /></QueryClientProvider>);
}
it('restores a saved original URL when persistence removed a malformed oversized source', async () => {
  mount();
  await waitFor(() => expect(mocks.nodes[0].src).toBe('/api/image-job-assets/recovered.jpg'));
  expect(mocks.nodes[0].assetId).toBe('result:v1:owner:job-old:0');
  expect(mocks.nodes[0].thumbnailSrc).toBe('/api/image-job-assets/preview.webp');
  expect(mocks.recover).toHaveBeenCalledWith(expect.objectContaining({ id: 'node' }), expect.objectContaining({ source: '/api/image-job-assets/recovered.jpg' }));
});

it('recovers the original result slot after an earlier placeholder was deleted', async () => {
  mocks.nodes = [{ id: 'remaining-node', type: 'IMAGE', loading: false, generationOwnerId: 'owner', taskId: 'job-old' }];
  vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({ jobs: [{
    task_id: 'job-old', status: 'succeeded', model: 'higgsfield-ai/soul/cinema',
    clientLiveTaskIds: ['deleted-node', 'remaining-node'],
    results: ['/first.png', '/second.png'], storage_status: 'saved',
  }] }) } as Response);
  mount();
  await waitFor(() => expect(mocks.nodes[0].src).toBe('/second.png'));
  expect(mocks.nodes[0].generationResultIndex).toBe(1);
});

it('places each of the four Midjourney results on the canvas under a single booked task', async () => {
  const results = ['/first.png', '/second.png', '/third.png', '/fourth.png'];
  mocks.nodes = [{ id: 'node', type: 'IMAGE', loading: true, generationOwnerId: 'owner', taskId: 'job-mj',
    width: 512, height: 512, x: 0, y: 0, batchTaskId: 'group-task' }];
  vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({ jobs: [] }) } as Response);
  vi.mocked(checkTaskStatus).mockResolvedValue({ status: 'succeeded', task_id: 'job-mj', modelId: 'midjourney-v8.2',
    clientLiveTaskIds: ['node'], results } as any);
  const onUpdate = vi.fn<UpdateGeneration>((id, src) => mocks.update(id, { src, loading: false }));
  mount(onUpdate);
  await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(4));
  expect(mocks.nodes.map(node => node.src)).toEqual(results);
  expect(mocks.nodes.map(node => node.generationResultIndex)).toEqual([0, 1, 2, 3]);
  expect(mocks.nodes.map(node => node.batchTaskId)).toEqual(Array(4).fill('group-task'));
  expect(new Set(mocks.nodes.map(node => `${node.x}:${node.y}`)).size).toBe(4);
  expect(mocks.nodes.every(node => node.taskId === 'job-mj')).toBe(true);
});

it('places each Nano Banana 3 layer on the canvas from one task', async () => {
  const results = ['/base.png', '/layer-a.png', '/layer-b.png'];
  mocks.nodes = [{ id: 'nano3-node', type: 'IMAGE', loading: true, generationOwnerId: 'owner', taskId: 'job-nano3',
    width: 512, height: 512, x: 0, y: 0, batchTaskId: 'batch-task' }];
  vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({ jobs: [] }) } as Response);
  vi.mocked(checkTaskStatus).mockResolvedValue({ status: 'succeeded', task_id: 'job-nano3', modelId: 'nano-banana-3',
    layers: true, clientLiveTaskIds: ['nano3-node'], results } as any);
  const onUpdate = vi.fn<UpdateGeneration>((id, src) => mocks.update(id, { src, loading: false }));

  mount(onUpdate);

  await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(3));
  expect(mocks.nodes.map(node => node.src)).toEqual(results);
  expect(mocks.nodes.map(node => node.generationResultIndex)).toEqual([0, 1, 2]);
  expect(mocks.nodes.map(node => node.batchTaskId)).toEqual(Array(3).fill('batch-task'));
  expect(new Set(mocks.nodes.map(node => `${node.x}:${node.y}`)).size).toBe(3);
});

it('backfills saved model and route names even when the retained preview already exists', async () => {
  mocks.nodes[0].thumbnailSrc = '/ready.preview.webp?token=preview.x';
  mocks.history.mockResolvedValue({ records: [{ id: 'record-old', userId: 'owner', status: 'SUCCESS', taskId: 'job-old', modelName: '历史模型', routeLabel: '历史线路', resultUrls: [] }] });
  mount();
  await waitFor(() => expect(mocks.nodes[0].generationInfo).toMatchObject({ modelName: '历史模型', routeLabel: '历史线路', recordId: 'record-old' }));
});
it('keeps a locally edited image when its original generation is still in the recovery list', async () => {
  mocks.nodes[0].assetId = 'local-background-removed';
  mocks.nodes[0].src = '';
  mocks.nodes[0].generationResultSrc = '/old-original';
  mount();
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(mocks.nodes[0].src).toBe('');
  expect(mocks.nodes[0].assetId).toBe('local-background-removed');
  expect(mocks.recover).not.toHaveBeenCalled();
});

it('backfills retained previews beyond the account API task batch limit', async () => {
  mocks.nodes = Array.from({ length: 105 }, (_, index) => ({ id: `node-${index}`, type: 'IMAGE', loading: false,
    generationOwnerId: 'owner', taskId: `job-${index}`, assetId: `result:v1:owner:job-${index}:0` }));
  vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({ jobs: [] }) } as Response);
  mocks.history.mockImplementation(async ({ taskIds }: { taskIds: string[] }) => ({ records: taskIds.slice(0, 100).map(taskId => ({
    userId: 'owner', status: 'SUCCESS', taskId, resultUrls: [], meta: { previewUrls: [`/api/image-job-assets/${taskId}.preview.webp?token=preview.fixture`] },
  })) }));
  mount();
  await waitFor(() => expect(mocks.nodes[104].thumbnailSrc).toBe('/api/image-job-assets/job-104.preview.webp?token=preview.fixture'));
  expect(mocks.history).toHaveBeenCalledTimes(2);
  expect(mocks.history.mock.calls.map(([options]) => options.taskIds.length)).toEqual([100, 5]);
});

it('releases the recovery lock after a stalled JSON body so focus can recover again', async () => {
  vi.useFakeTimers();
  vi.mocked(fetch).mockResolvedValueOnce({ ok: true, json: () => new Promise(() => {}) } as Response);
  try {
    mount();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(fetch).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(20_001); });
    await act(async () => { window.dispatchEvent(new Event('focus')); await vi.advanceTimersByTimeAsync(0); });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(mocks.nodes[0].src).toBe('/api/image-job-assets/recovered.jpg');
  } finally { vi.useRealTimers(); }
});

it('does not reopen a completed canvas image using a stale recovery snapshot', async () => {
  mocks.nodes[0].loading = true;
  let release!: () => void;
  vi.mocked(persistImageJobCredentials).mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
  mount();
  await waitFor(() => expect(release).toBeDefined());
  // The normal task poll completes while recovery awaits IndexedDB persistence.
  mocks.nodes = [{ ...mocks.nodes[0], loading: false, src: '/completed.png', generationResultSrc: '/completed.png' }];
  await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(mocks.nodes[0].loading).toBe(false);
  expect(mocks.nodes[0].src).toBe('/api/image-job-assets/recovered.jpg');
});
