import 'fake-indexeddb/auto';
import { Blob as NodeBlob } from 'node:buffer';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { clear } from 'idb-keyval';
import { expect, it, vi } from 'vitest';
import { imageResultStore } from '../services/imageResultStore';
import { LocalStoragePanel } from './LocalStoragePanel';

it('asks for confirmation and refreshes the original cache usage after clearing it', async () => {
  vi.stubGlobal('Blob', NodeBlob);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  try {
    await clear();
    const { id } = await imageResultStore.register({ ownerId: 'owner', jobId: 'storage-panel', originalUrl: '/original.png' });
    await imageResultStore.putOriginal(id, new Blob([new Uint8Array(1024 * 1024)], { type: 'image/png' }));

    render(<LocalStoragePanel />);
    await screen.findByText(/浏览器原图缓存 1 MB.*1 张/);
    const clearButton = screen.getByRole('button', { name: '清空原图缓存' });
    fireEvent.click(clearButton);
    await waitFor(async () => expect(await imageResultStore.getOriginal(id)).toBeTruthy());

    fireEvent.click(clearButton);
    expect(confirm).toHaveBeenCalledTimes(2);
    await screen.findByText(/浏览器原图缓存 0 KB.*0 张/);
    expect(screen.getByRole('status').textContent).toBe('已清理 1 张浏览器原图缓存');
    expect(await imageResultStore.getOriginal(id)).toBeUndefined();
  } finally {
    await clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
