import { useCallback, useEffect, useRef, useState } from 'react';
import { imageResultStore, type ImageStorageSummary } from '../services/imageResultStore';
import { localFolderSave, type LocalFolderState } from '../services/localFolderSave';
import { DownloadsHelp, LocalFolderBrowser } from './LocalFolderBrowser';

const formatBytes = (bytes: number | null | undefined) => {
  if (!Number.isFinite(Number(bytes))) return '—';
  const value = Number(bytes);
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(1)} GB`;
  if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(0)} MB`;
  return `${Math.max(0, Math.round(value / 1024))} KB`;
};

// Where this browser keeps originals: its own cache (sized to the real quota,
// protected from eviction when the browser agrees) and, on Chrome / Edge
// desktop, a folder the user picks so originals land on their own disk.
export const LocalStoragePanel = () => {
  const [summary, setSummary] = useState<ImageStorageSummary | null>(null);
  const [folder, setFolder] = useState<{ state: LocalFolderState; name: string; path?: string }>({ state: 'none', name: '' });
  const [message, setMessage] = useState('');
  const [clearing, setClearing] = useState(false);
  const [dialog, setDialog] = useState<'folder' | 'help' | null>(null);
  const refreshSequence = useRef(0);

  const refresh = useCallback(async () => {
    const sequence = ++refreshSequence.current;
    const [next, status] = await Promise.all([
      imageResultStore.getStorageSummary().catch(() => null),
      localFolderSave.getStatus().catch(() => ({ state: 'none' as LocalFolderState, name: '' })),
    ]);
    if (sequence === refreshSequence.current) {
      setSummary(next);
      setFolder(status);
    }
  }, []);

  useEffect(() => {
    void refresh();
    return localFolderSave.subscribe(() => void refresh());
  }, [refresh]);

  const run = async (work: () => Promise<string>) => {
    try { setMessage(await work()); }
    catch (error: any) { if (error?.name !== 'AbortError') setMessage(error?.message || '操作失败，请重试'); }
    await refresh();
  };

  const clearOriginals = async () => {
    if (!window.confirm('清空本浏览器中所有账号的生成原图缓存？预览、历史记录和下载到电脑的文件会保留。云端已过期且未下载的原图可能无法恢复。')) return;
    setClearing(true);
    try {
      await run(async () => `已清理 ${await imageResultStore.clearOriginals()} 张浏览器原图缓存`);
    } finally {
      setClearing(false);
    }
  };

  const editPath = () => {
    const input = window.prompt('这个文件夹在电脑上的完整位置（例如 D:\\AIGC图片下载）。只用来提示你，不会上传。', folder.path || '');
    if (input !== null) { localFolderSave.setPathNote(input); void refresh(); }
  };

  const usedPercent = summary?.budgetBytes ? Math.min(100, Math.round((summary.originalBytes / summary.budgetBytes) * 100)) : 0;

  return (
    <div className="bg-white/5 border border-white/10 rounded-xl p-3.5 space-y-3" aria-label="本地存储">
      <div>
        <div className="text-sm text-gray-200 font-medium">本地存储</div>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-gray-400">
            {summary ? `浏览器原图缓存 ${formatBytes(summary.originalBytes)} / ${formatBytes(summary.budgetBytes)}（${summary.cachedOriginals} 张）` : '暂未读到浏览器原图缓存占用'}
            {summary?.persisted === true ? ' · 已启用浏览器持久存储' : summary?.persisted === false ? ' · 浏览器空间紧张时可能被清理' : ''}
          </div>
          <button type="button" disabled={clearing} onClick={() => void clearOriginals()} className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-gray-200 hover:bg-white/10 disabled:opacity-50">
            {clearing ? '正在清空…' : '清空原图缓存'}
          </button>
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuenow={summary ? usedPercent : undefined} aria-valuemin={0} aria-valuemax={100} aria-label="原图缓存占用">
          <div className="h-full rounded-full bg-blue-400/70" style={{ width: `${usedPercent}%` }} />
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 text-xs text-gray-400">
          {folder.state === 'unsupported' && '保存到本地文件夹需要 Chrome 或 Edge 桌面版，当前使用浏览器默认下载。'}
          {folder.state === 'none' && '选择一个文件夹后，自动下载的原图会直接保存到这里。'}
          {folder.state === 'granted' && <>自动下载保存到：<span className="text-gray-200">{folder.path || folder.name}</span>{!folder.path && <span className="block text-gray-500">网页看不到文件夹的完整位置，点「填写位置」记下它（如 D:\AIGC图片下载），以后好找。</span>}</>}
          {(folder.state === 'prompt' || folder.state === 'denied') && <>文件夹「<span className="text-gray-200">{folder.name}</span>」需要重新授权，授权前使用浏览器默认下载。</>}
        </div>
        {folder.state !== 'unsupported' && (
          <div className="flex shrink-0 gap-2">
            {(folder.state === 'prompt' || folder.state === 'denied') && (
              <button type="button" onClick={() => run(async () => await localFolderSave.requestAccess() ? '已重新授权' : '未获得文件夹授权，将使用浏览器默认下载')} className="rounded-lg bg-blue-500/80 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500">
                重新授权
              </button>
            )}
            <button type="button" onClick={() => run(async () => {
              const { remembered } = await localFolderSave.chooseFolder();
              return remembered ? '已设置保存文件夹' : '文件夹已设为当前页面的保存位置，刷新后请重新选择';
            })} className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-gray-200 hover:bg-white/10">
              {folder.state === 'none' ? '选择文件夹' : '更换'}
            </button>
            {folder.state === 'granted' && (
              <button type="button" onClick={editPath} className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-gray-200 hover:bg-white/10">
                {folder.path ? '修改位置' : '填写位置'}
              </button>
            )}
            {folder.state !== 'none' && (
              <button type="button" onClick={() => run(async () => {
                await localFolderSave.forgetFolder();
                return '已改回浏览器默认下载';
              })} className="rounded-lg px-3 py-1.5 text-xs text-gray-400 hover:bg-white/5 hover:text-gray-200">
                停用
              </button>
            )}
          </div>
        )}
      </div>
      <div className="flex justify-end border-t border-white/5 pt-2.5">
        {folder.state === 'granted' ? (
          <button type="button" onClick={() => setDialog('folder')} className="rounded-lg px-2.5 py-1 text-xs font-medium text-blue-300 hover:bg-blue-400/10">
            查看已保存图片 →
          </button>
        ) : (
          <button type="button" onClick={() => setDialog('help')} className="rounded-lg px-2.5 py-1 text-xs font-medium text-blue-300 hover:bg-blue-400/10">
            如何打开下载目录？
          </button>
        )}
      </div>
      {message && <div className="text-xs text-emerald-300/80" role="status">{message}</div>}
      {dialog === 'folder' && <LocalFolderBrowser folderName={folder.name} folderPath={folder.path} onClose={() => setDialog(null)} />}
      {dialog === 'help' && <DownloadsHelp onClose={() => setDialog(null)} />}
    </div>
  );
};
