import { refreshImageModelCatalog } from '../src/config/imageModels';
import { refreshImageRouteCatalog } from '../src/config/imageRoutes';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import imageModelCatalog from '../config/imageModels.json';
import imageRouteCatalog from '../config/imageRoutes.json';
import ImageFormConfig from './ImageFormConfig';
import { useSelectionStore } from '../src/store/selectionStore';

const stubCatalogFetch = () => vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
  const url = String(input);
  const catalog = url.includes('/image-models/catalog') ? imageModelCatalog : imageRouteCatalog;
  return new Response(JSON.stringify(catalog), { status: 200 });
}));

beforeEach(() => stubCatalogFetch());
afterEach(() => vi.unstubAllGlobals());

describe('ImageFormConfig transfer controls', () => {
  it('shows fast transfer and auto download beside the line, without format, compression or moderation', async () => {
    useSelectionStore.setState({ imageModel: 'gpt-image-2.5-sunburst', autoDownloadOnSuccess: true } as any);
    render(<ImageFormConfig />);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(screen.getByRole('switch', { name: '极速传输' })).toBeTruthy();
    expect((screen.getByLabelText('自动下载') as HTMLInputElement).checked).toBe(true);
    for (const removed of ['格式', '压缩率', '审核强度']) expect(screen.queryByText(removed)).toBeNull();
  });

  it('shows RouteK background settings and disables layers without a reference image', async () => {
    useSelectionStore.setState({
      imageModel: 'nano-banana-3',
      imageLine: 'routek',
      imageSize: '2k',
      nanoBananaBackground: 'TRANSPARENT',
      nanoBananaWebSearch: true,
      referenceImages: [],
    } as any);
    render(<ImageFormConfig />);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

    expect(screen.getByText('背景')).toBeTruthy();
    expect(screen.getByText('透明')).toBeTruthy();
    expect((screen.getByLabelText('网页搜索') as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText('推理强度')).toBeTruthy();
    expect((screen.getByLabelText('分层输出') as HTMLInputElement).disabled).toBe(true);
  });

  it('keeps RouteK layer surcharge at its base size price', async () => {
    useSelectionStore.setState({
      imageModel: 'nano-banana-3',
      imageLine: 'routek',
      imageSize: '2k',
      quantity: 1,
      nanoBananaLayers: true,
      referenceImages: ['reference-image'],
    } as any);
    render(<ImageFormConfig />);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

    expect(screen.getAllByText(/4\.5/).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/含分层 \+3/)).toBeNull();
  });

  it('uses RouteK thinking levels and relies on its documented layer transparency controls', async () => {
    stubCatalogFetch();
    useSelectionStore.setState({
      imageModel: 'nano-banana-3',
      imageLine: 'routek',
      imageSize: '2k',
      thinkingLevel: 'MINIMAL',
      nanoBananaLayers: true,
      referenceImages: ['reference-image'],
    } as any);
    render(<ImageFormConfig />);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

    expect(screen.getByRole('button', { name: /MINIMAL/ }).textContent).toContain('MINIMAL');
    expect(screen.getByText('背景')).toBeTruthy();
    expect((screen.getByLabelText('分层输出') as HTMLInputElement).disabled).toBe(false);
    expect(screen.getAllByText(/4\.5/).length).toBeGreaterThanOrEqual(2);
  });
});

it('prices the official Midjourney line per four-image group', async () => {
  useSelectionStore.setState({ imageModel: 'midjourney-v8.2-tehui', imageLine: '官转特价线路', imageSize: '1k', quantity: 1 });
  render(<ImageFormConfig />);
  expect(await screen.findByText(/每组 8\.0 点，每组通常返回 4 张原图/)).toBeTruthy();
});

it('loads a managed V9 model, quotes HD by group and isolates its controls from V8.2', async () => {
  const id = 'midjourney-v9';
  const model = { ...imageModelCatalog.models.find(m => m.id === 'midjourney-v8.2-tehui'),
    id, label: 'Midjourney V9', routeFamily: id, modelFamily: id, requestModel: id };
  const route = { ...imageRouteCatalog.routes.find(r => r.id === 'midjourney-v8.2-osodm-wending'),
    id: 'midjourney-v9-osodm-wending', modelFamily: id, pointCost: 16, mj9Prices: { hd: 21.5 } };
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) =>
    new Response(JSON.stringify(String(input).includes('/image-models/catalog')
      ? { ...imageModelCatalog, models: [...imageModelCatalog.models, model] }
      : { ...imageRouteCatalog, routes: [...imageRouteCatalog.routes, route] }))));
  await Promise.all([refreshImageModelCatalog(), refreshImageRouteCatalog()]);
  useSelectionStore.setState({ imageModel: id, imageLine: '稳定线路', quantity: 2, mj9Hd: false });
  const view = render(<ImageFormConfig />);
  expect(screen.getByText(/每组 16.0 点/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('V9 生成模式'), { target: { value: 'hd' } });
  expect(screen.getByText(/每组 21.5 点/)).toBeTruthy();
  expect(screen.getByText('43.0')).toBeTruthy();
  act(() => useSelectionStore.setState({ imageModel: 'midjourney-v8.2-tehui' }));
  expect(screen.queryByLabelText('V9 生成模式')).toBeNull();
  expect(screen.queryByText('V9 历史')).toBeNull();
  view.unmount();
  stubCatalogFetch();
  await Promise.all([refreshImageModelCatalog(), refreshImageRouteCatalog()]);
});
