(function (root) {
  'use strict';
  const store = root.ImageResultStore;
  const runtime = root.ClassicImageRuntime;
  const fetchBlob = root.fetchClassicImageBlob;
  if (!store || !runtime || !fetchBlob) return;
  const originals = runtime.createPreviewDecodeQueue(1, { maxPending: 120, waitMs: 180000 });
  const downloads = runtime.createPreviewDecodeQueue(1, { maxPending: 120, waitMs: 180000 });
  const lifecycle = runtime.createPreviewDecodeQueue(1, { maxPending: 120, waitMs: 600000 });
  const decoders = runtime.createPreviewDecodeQueue(1);
  const pending = new Map(), caching = new Map();
  let reader, readerOwner;
  const owner = () => String(root.classicImageJobOwner || '');
  const usable = blob => blob?.size > 0 && (!blob.type || blob.type.startsWith('image/'));
  const time = value => typeof value === 'number' ? value : Date.parse(value || '') || 0;
  const current = expected => { if (expected !== owner()) throw new Error('账号已切换，请在当前账号重试'); };
  const bindings = () => typeof classicImageBindings !== 'undefined' ? classicImageBindings : new Map();
  const previewMeta = preview => ({ previewVersion: 1, ...(preview.originalWidth ? { width: preview.originalWidth, height: preview.originalHeight } : {}) });
  async function infoFor(id, src) {
    const expected = owner();
    let info;
    if (id?.startsWith('result:v1:')) info = await store.getState(id).catch(() => null);
    current(expected);
    if (!info && !src && id && expected) info = await store.find(expected, id);
    current(expected);
    if (!info && src && expected) info = await store.find(expected, src);
    current(expected);
    return info?.ownerId === expected ? info : null;
  }
  async function localOriginal(info) {
    const shared = await store.getOriginal(info.id).catch(() => null); current(info.ownerId);
    if (usable(shared)) return shared;
    const old = await root.readClassicImageCache?.('images', info.legacyClassicId || info.id).catch(() => null);
    current(info.ownerId);
    return usable(old?.blob) ? old.blob : null;
  }
  async function localPreview(info) {
    const shared = await store.getPreview(info.id).catch(() => null); current(info.ownerId);
    if (usable(shared)) return { blob: shared, version: 1, width: info.width, height: info.height };
    const old = await root.readClassicImageCache?.('previews', info.legacyClassicId || info.id).catch(() => null);
    current(info.ownerId);
    return usable(old?.blob) ? old : null;
  }
  async function cacheState(info) {
    const state = await store.getState(info.id); current(info.ownerId);
    // Badges query keys only; never clone every full-resolution Blob to count
    // cache availability. Legacy bytes remain in their original database.
    const old = await root.getClassicImageCacheState?.(info.legacyClassicId || info.id).catch(() => null);
    current(info.ownerId);
    if (old?.originalCached) state.originalCached = true;
    if (old?.previewCached) state.previewCached = true;
    if (state.originalCached && state.previewCached) state.cacheError = null;
    else if (state.originalCached && !state.previewCacheError) state.cacheError = null;
    return state;
  }
  async function ensureOriginal(info, signal) {
    current(info.ownerId);
    const existing = pending.get(info.id); if (existing) return existing;
    const work = originals.run(async () => {
      current(info.ownerId);
      const unpin = store.pin(info.id);
      try {
        const local = await localOriginal(info).catch(error => {
          root.console?.warn('本浏览器缓存暂不可读，尝试云端原图', error); return null;
        });
        current(info.ownerId);
        if (usable(local)) return local;
        // Durable original preparation is shared with background caching; an
        // offscreen preview cancelling its lease must not cancel other readers.
        let blob;
        try { blob = await fetchBlob(info.originalUrl); }
        catch (error) {
          const latest = await store.getState(info.id).catch(() => null);
          current(info.ownerId);
          if (!latest?.originalUrl || latest.originalUrl === info.originalUrl) throw error;
          blob = await fetchBlob(latest.originalUrl);
        }
        current(info.ownerId);
        if (!usable(blob)) throw new Error('返回内容不是有效图片');
        try { await store.putOriginal(info.id, blob, undefined, { skipIfCleared: true }); }
        catch (error) { root.console?.warn('原图可读取，但本浏览器缓存写入失败', error); }
        current(info.ownerId);
        return blob;
      } finally { unpin(); }
    });
    pending.set(info.id, work);
    try { return await work; } finally { if (pending.get(info.id) === work) pending.delete(info.id); }
  }
  async function readOriginal(src, id, signal) {
    const expected = owner();
    const info = await infoFor(id, src);
    current(expected);
    if (info) return ensureOriginal(info, signal);
    const candidates = [id, src].filter(Boolean);
    for (const candidate of candidates) {
      const cached = await root.readClassicImageCache?.('images', candidate).catch(() => null);
      current(expected);
      if (usable(cached?.blob)) return cached.blob;
    }
    // Unowned legacy bytes are read only through an explicit legacy record ID.
    const blob = await fetchBlob(src, signal); current(expected); return blob;
  }
  async function refreshBadge(card, id, details) {
    if (!card?.isConnected) return;
    const expected = owner();
    const info = await infoFor(id, card.dataset.fullUrl).catch(() => null);
    let state = details;
    if (info) state = await cacheState(info).catch(() => details || { cacheError: 'CACHE_UNAVAILABLE' });
    if (!card.isConnected || expected !== owner()) return;
    const badge = card.querySelector('.history-cache-badge'); if (!badge) return;
    const cacheError = state?.cacheError;
    let label = state?.originalCached ? '原图已缓存（本浏览器）' : state?.previewCached ? '仅预览已缓存，请下载原图' : '云端暂存 · 请尽快下载';
    if (!state?.originalCached && info?.cloudExpiresAt && info.cloudExpiresAt <= Date.now()) label = state?.previewCached
      ? '仅预览已缓存 · 云端原图已过期，可从本地文件恢复' : '云端原图已过期 · 从本地文件恢复';
    if (cacheError) label += cacheError === 'QUOTA' || cacheError.name === 'QuotaExceededError' ? ' · 缓存空间不足' : ' · 缓存暂不可读';
    if (state?.downloadState === 'started') label += ' · 已发起下载';
    if (state?.downloadState === 'claimed') label += ' · 请核对下载记录，可手动下载';
    // A small icon: quiet when the original is safe, coloured only when the
    // user should act. The full sentence stays as accessible text and tooltip.
    const expired = !state?.originalCached && info?.cloudExpiresAt && info.cloudExpiresAt <= Date.now();
      const tone = cacheError || expired ? 'alert' : state?.originalCached ? 'local' : 'cloud';
    renderBadge(badge, tone, label, '浏览器缓存可能被清理；已发起下载不代表浏览器已完成文件保存，请检查下载记录。');
  }
  const BADGE_ICONS = { local: '✓', cloud: '☁', alert: '!', syncing: '…' };
  function renderBadge(badge, tone, label, note = '') {
    badge.className = 'history-cache-badge ' + tone;
    badge.textContent = '';
    const icon = root.document.createElement('span');
    icon.className = 'history-cache-icon'; icon.setAttribute('aria-hidden', 'true'); icon.textContent = BADGE_ICONS[tone] || '•';
    const text = root.document.createElement('span');
    text.className = 'history-cache-label'; text.textContent = label;
    badge.append(icon, text);
    badge.title = note ? `${label}\n${note}` : label;
    badge.setAttribute('role', 'img');
    badge.setAttribute('aria-label', label);
  }
  root.renderClassicCacheBadge = renderBadge;
  // Touch screens have no hover tooltip; a tap shows the full status instead.
  root.document.addEventListener('click', event => {
    const badge = event.target?.closest?.('.history-cache-badge');
    if (!badge) return;
    event.stopPropagation();
    const label = badge.querySelector('.history-cache-label')?.textContent || badge.textContent;
    if (label) root.showSoftToast?.(label);
  }, true);
  function refreshCards(id) {
    root.document.querySelectorAll('[data-asset-id]').forEach(card => { if (card.dataset.assetId === id) void refreshBadge(card, id); });
  }
  function filename(info, prompt, blob) {
    const label = String(prompt || '生成图片').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().slice(0, 50);
    const ext = { 'image/gif': 'gif', 'image/webp': 'webp', 'image/jpeg': 'jpg' }[blob.type.split(';')[0]] || 'png';
    return label + '-' + String(info.jobId || info.id).replace(/[^a-zA-Z0-9_-]/g, '_').slice(-32) + '-' + (info.outputIndex + 1) + '.' + ext;
  }
  function triggerDownload(blob, name) {
    const url = root.URL.createObjectURL(blob);
    try {
      const anchor = root.document.createElement('a'); anchor.href = url; anchor.download = name;
      root.document.body.appendChild(anchor); try { anchor.click(); } finally { anchor.remove(); }
    } finally { root.setTimeout(() => root.URL.revokeObjectURL(url), 2000); }
  }
  async function downloadResult(info, prompt, manual = false, preparedBlob) {
    return downloads.run(async () => {
      current(info.ownerId);
      if (!manual && !store.getAutoDownloadPreference()) return false;
      const blob = preparedBlob || await ensureOriginal(info);
      current(info.ownerId);
      const token = await store.claimDownload(info.id, 'classic');
      if (!manual && !token) return false;
      current(info.ownerId);
      if (!manual && !store.getAutoDownloadPreference()) return false;
      // A chosen local folder takes the file directly; otherwise a normal download.
      const savedName = await root.LocalFolderSave?.saveBlob(blob, filename(info, prompt, blob)).catch(error => { root.console?.warn('Local folder save failed; using download', error); return null; });
      current(info.ownerId);
      if (!savedName) triggerDownload(blob, filename(info, prompt, blob));
      else if (manual) root.showSoftToast?.('已保存到本地文件夹：' + savedName);
      if (token) await store.markDownloadStarted(info.id, token).catch(error => root.console?.warn('下载已发起，状态未能写入浏览器缓存', error));
      refreshCards(info.id);
      return true;
    });
  }
  function resultInfo(record) {
    const expected = String(record.ownerId || owner());
    if (!expected || expected !== owner()) return;
    const jobId = String(record.jobId || record.taskId || record.id || '');
    if (!jobId) return;
    const outputIndex = Math.max(0, Math.floor(Number(record.outputIndex) || 0));
    return {
      id: store.resultId(expected, jobId, outputIndex), ownerId: expected, jobId, outputIndex,
      originalUrl: record.fullUrl || record.originalUrl || record.url,
      previewUrl: record.previewUrl || '', createdAt: time(record.createdAt),
      cloudExpiresAt: time(record.cloudExpiresAt) || undefined,
      cloudBacked: Boolean(record.cloudExpiresAt),
      storageStatus: record.storageStatus || '',
      legacyClassicId: record.legacyId || '',
    };
  }
  async function registerResultInfo(info) {
    await store.register(info);
    current(info.ownerId);
    await store.linkLegacySource(info.id, info.ownerId);
    current(info.ownerId);
    return store.getState(info.id);
  }
  async function registerResult(record) {
    const info = resultInfo(record);
    if (info) return registerResultInfo(info);
  }
  async function cacheResult(record) {
    const info = resultInfo(record);
    if (!info) return;
    const id = info.id, expected = info.ownerId;
    const registered = await registerResultInfo(info).catch(error => {
      current(expected);
      root.console?.warn('浏览器缓存记录未能保存，继续读取原图', error);
      return null;
    });
    if (caching.has(id)) return caching.get(id);
    const work = lifecycle.run(async () => {
      current(expected);
      const cached = await store.getState(id).catch(() => null);
      const latest = cached?.ownerId === expected ? cached : info;
      if (!registered && info.originalUrl) latest.originalUrl = info.originalUrl;
      const blob = await ensureOriginal(latest);
      current(expected);
      if (record.autoDownloadEligible !== false && store.getAutoDownloadPreference()) {
        try { await downloadResult(info, record.prompt, false, blob); }
        catch (error) { root.console?.warn('自动下载未发起，请手动下载原图', error); }
      }
      try {
        if (!(await cacheState(latest)).previewCached) {
          const prepared = await decoders.run(async () => {
            current(expected);
            if (latest.previewUrl && latest.previewUrl !== latest.originalUrl) {
              try {
                const source = await fetchBlob(latest.previewUrl); current(expected);
                const preview = await runtime.makeBrowserPreview(source); current(expected);
                return { preview, metadata: { previewVersion: 1 } };
              } catch (error) { current(expected); root.console?.warn('服务端预览暂不可读，使用原图制作预览', error); }
            }
            return { preview: await runtime.makeBrowserPreview(blob), metadata: null };
          });
          current(expected);
          await store.putPreview(id, prepared.preview.blob, prepared.metadata || previewMeta(prepared.preview));
        }
      } catch (error) { root.console?.warn('原图可读取，预览缓存未保存', error); }
      current(expected);
      refreshCards(info.id);
      return cacheState(info).catch(error => {
        current(expected);
        root.console?.warn('无法读取浏览器缓存状态', error);
        return { ...info, originalCached: false, previewCached: false, cacheError: 'CACHE_UNAVAILABLE' };
      });
    });
    caching.set(id, work);
    try { return await work; } finally { if (caching.get(id) === work) caching.delete(id); }
  }
  async function restoreFile(id, file) {
    const info = await infoFor(id); if (!info) throw new Error('请先登录对应账号再恢复这张图片');
    if (!usable(file) || file.size > 100 * 1024 * 1024) throw new Error('请选择小于100MB的图片原文件');
    current(info.ownerId);
    await store.putOriginal(info.id, file);
    const preview = await decoders.run(() => runtime.makeBrowserPreview(file));
    current(info.ownerId);
    await store.putPreview(info.id, preview.blob, previewMeta(preview));
    bindings().forEach((input, img) => {
      if (input.id === info.id || input.src === info.originalUrl) {
        if (typeof classicImageBinder !== 'undefined') { classicImageBinder?.unbind(img); classicImageBinder?.bind(img, { ...input, id: info.id, retry: true }); }
      }
    });
    refreshCards(info.id);
  }
  root.ClassicResultAssets = { cacheResult, registerResult, readOriginal, refreshBadge, restoreFile, downloadResult };
  root.cacheClassicResult = cacheResult;
  root.refreshClassicCacheBadge = refreshBadge;
  root.restoreClassicLocalFile = (id, src) => {
    const picker = root.document.createElement('input'); picker.type = 'file'; picker.accept = 'image/*';
    picker.onchange = async () => {
      const info = await infoFor(id, src);
      try { if (info && picker.files?.[0]) { await restoreFile(info.id, picker.files[0]); root.showSoftToast?.('原图已恢复到本浏览器'); } }
      catch (error) { root.showSoftToast?.(error.message || '恢复失败，请重试'); }
    };
    picker.click();
  };
  getClassicImageReader = function () {
    const activeOwner = owner();
    if (reader && readerOwner === activeOwner) return reader;
    readerOwner = activeOwner;
    reader = runtime.createAssetReader({
      decodeQueue: decoders,
      readOriginal: async (id, src) => {
        const expected = owner();
        const info = await infoFor(id, src);
        current(expected);
        if (info) {
          return localOriginal(info);
        }
        const old = await root.readClassicImageCache?.('images', id).catch(() => null);
        current(expected);
        return old?.blob || null;
      },
      readPreview: async id => {
        const expected = owner();
        const info = await infoFor(id);
        if (info) {
          return localPreview(info);
        }
        const old = await root.readClassicImageCache?.('previews', id); current(expected); return old;
      },
      writeOriginal: async (id, blob) => {
        const info = await infoFor(id);
        if (info) return (await store.putOriginal(info.id, blob, undefined, { skipIfCleared: true })).originalCached;
        if (!owner()) await root.writeClassicImageCache?.('images', id, { blob });
        else throw new Error('图片尚未登记，原图缓存等待恢复');
      },
      writePreview: async (id, preview) => {
        const info = await infoFor(id);
        if (info) await store.putPreview(info.id, preview.blob, previewMeta(preview));
        else if (!owner()) await root.writeClassicImageCache?.('previews', id, preview);
        else throw new Error('图片尚未登记，预览缓存等待恢复');
      },
      getCacheState: async id => {
        const info = await infoFor(id); return info ? cacheState(info) : null;
      },
      fetchBlob: async (src, signal) => {
        const expected = owner();
        const info = await infoFor('', src);
        current(expected);
        const blob = await (info && src === info.originalUrl ? ensureOriginal(info, signal) : fetchBlob(src, signal));
        current(expected); return blob;
      },
      validateOriginalBlob: async blob => usable(blob),
      validateBlob: async blob => {
        if (!usable(blob)) return false;
        const bitmap = await runtime.decodeBrowserBlob(blob);
        try { return bitmap.width > 0 && bitmap.height > 0; } finally { bitmap.close(); }
      },
      makePreview: runtime.makeBrowserPreview,
    });
    return reader;
  };
  const legacyState = root.setClassicImageState;
  async function showReadError(img, id, details) {
    const expected = owner();
    const info = await infoFor(id, bindings().get(img)?.src).catch(() => null);
    const state = info ? await cacheState(info).catch(() => null) : details;
    if (!img.isConnected || expected !== owner()) return;
    const message = img.parentElement.querySelector(':scope > .classic-image-status');
    if (!message || !message.firstChild || message.firstChild.nodeType !== 3) return;
    let label = '图片读取失败 · 请重试读取或从本地恢复';
    if (!state?.originalCached && info?.cloudExpiresAt && info.cloudExpiresAt <= Date.now()) label = '云端原图已过期 · 请从本地文件恢复';
    else if (state?.cacheError) label = state.cacheError === 'QUOTA' ? '缓存空间不足 · 请下载原图' : '缓存暂不可读 · 请重试读取';
    else if (/Invalid image|decode|不是有效图片/i.test(details?.error?.message || '')) label = '图片数据无法解码 · 请重试或从本地恢复';
    else if (/network|fetch|timed out|超时|读取失败 \(5/i.test(details?.error?.message || '')) label = '网络读取失败 · 请重试读取';
    message.firstChild.nodeValue = label;
  }
  setClassicImageState = function (img, state, details) {
    if (state !== 'ready' && state !== 'queued') legacyState?.(img, state);
    if (!img?.isConnected) return;
    const parent = img.parentElement;
    if (state === 'queued') {
      legacyState?.(img, 'reading');
      const label = parent.querySelector('.classic-image-status'); if (label) label.textContent = '等待读取…';
    }
    if (state === 'ready') parent.querySelector(':scope > .classic-image-status')?.remove();
    const card = img.closest('[data-asset-id], .history-item, .classic-live-card');
    if (card) void refreshBadge(card, card.dataset.assetId || bindings().get(img)?.id, details);
    if (state === 'failed' || state === 'missing') void showReadError(img, card?.dataset.assetId || bindings().get(img)?.id, details);
  };
  const legacyDownload = root.downloadSingleImg;
  downloadSingleImg = async function (src, id) {
    const expected = owner();
    try {
      const info = await infoFor(id, src); current(expected);
      if (!info) return legacyDownload?.(src);
      await downloadResult(info, '', true);
      root.showSoftToast?.('已发起原图下载，请查看浏览器下载记录');
    } catch (error) { root.showSoftToast?.(error.message || '原图读取失败，请重试或从本地恢复'); }
  };
  function syncPreference() {
    const checkbox = root.document.getElementById('classicAutoDownload');
    if (checkbox) checkbox.checked = store.getAutoDownloadPreference();
    syncTransferToggle();
  }
  // Fast transfer only changes anything on lines that return upstream links.
  function syncTransferToggle() {
    const toggle = root.document.getElementById('classicFastToggle');
    if (!toggle) return;
    const route = root.getClassicSubmitRoute?.();
    const supported = route?.modelFamily !== 'midjourney-v9' && route?.resultKind === 'url';
    const active = supported && store.getStorageModePreference?.() === 'fast';
    toggle.disabled = !supported;
    toggle.setAttribute('aria-checked', String(active));
    toggle.classList.toggle('active', active);
    // Lines without fast transfer read as a normal state, not an error.
    toggle.classList.toggle('is-standard', !supported);
    toggle.textContent = !supported ? '标准传输' : '⚡ 极速 · ' + (active ? '开' : '关');
    toggle.title = !supported
      ? '此线路使用标准传输，生成和下载都正常；极速只在部分线路可选'
      : '原图直接传到你的设备，速度更快；云端只保留预览。关闭时原图在云端暂存 4 小时';
    syncRetentionNotice(active);
  }
  // With fast transfer on, the original is not kept in the cloud.
  function syncRetentionNotice(fast) {
    root.document.querySelectorAll('[data-retention-notice]').forEach(notice => {
      notice.innerHTML = fast
        ? '已开启极速：原图直接传到你的设备，<strong>不在云端保存</strong>，请及时下载；预览保留 30 天，生成记录长期保留。'
        : '原图云端仅保留 <strong>4 小时</strong>，请尽快下载到本地；预览保留 30 天，生成记录长期保留。';
    });
  }
  root.syncClassicTransferToggle = syncTransferToggle;
  root.downloadClassicUnprocessed = async () => {
    const records = await root.readHistoryRecordsFromDB?.() || [];
    let started = 0;
    for (const record of records) {
      if (record.ownerId !== owner()) continue;
      const info = await infoFor(record.assetId || record.id, record.fullUrl);
      if (info && !(await store.getState(info.id)).downloadState) {
        try { if (await downloadResult(info, record.prompt, true)) started++; } catch (error) { root.console?.warn('原图下载失败', error); }
      }
    }
    root.showSoftToast?.('已发起 ' + started + ' 张原图下载，请查看浏览器下载记录');
  };
  root.document.addEventListener('DOMContentLoaded', () => {
    syncPreference();
    root.document.getElementById('classicAutoDownload')?.addEventListener('change', event => store.setAutoDownloadPreference(event.target.checked));
    // Shares the canvas preference; disabled on lines without upstream links.
    root.document.getElementById('classicFastToggle')?.addEventListener('click', event => {
      const toggle = event.currentTarget;
      if (toggle.disabled) return;
      store.setStorageModePreference?.(toggle.getAttribute('aria-checked') === 'true' ? 'standard' : 'fast');
    });
  });
  root.addEventListener('storage', syncPreference);
  root.addEventListener('image-auto-download-change', syncPreference);
  root.addEventListener('image-storage-mode-change', syncPreference);
  root.addEventListener('auth-session-change', () => { reader = null; readerOwner = undefined; });
})(window);

// 我的 → 本地存储: cache usage and the optional local save folder.
(function (root) {
  const doc = root.document;
  let renderSequence = 0;
  const formatBytes = value => {
    const n = Number(value);
    if (!Number.isFinite(n)) return '—';
    if (n >= 1024 ** 3) return (n / 1024 ** 3).toFixed(1) + ' GB';
    if (n >= 1024 ** 2) return Math.round(n / 1024 ** 2) + ' MB';
    return Math.max(0, Math.round(n / 1024)) + ' KB';
  };
  async function render() {
    const usage = doc.getElementById('classicStorageUsage');
    if (!usage) return;
    const sequence = ++renderSequence;
    const store = root.ImageResultStore, folder = root.LocalFolderSave;
    const [summary, folderStatus] = await Promise.all([
      store?.getStorageSummary?.().catch(() => null),
      folder?.getStatus?.().catch(() => null),
    ]);
    if (sequence !== renderSequence) return;
    const fill = doc.getElementById('classicStorageBarFill');
    if (summary) {
      const guard = summary.persisted === true ? ' · 已启用浏览器持久存储' : summary.persisted === false ? ' · 浏览器空间紧张时可能被清理' : '';
      usage.textContent = `浏览器原图缓存 ${formatBytes(summary.originalBytes)} / ${formatBytes(summary.budgetBytes)}（${summary.cachedOriginals} 张）${guard}`;
      const percent = summary.budgetBytes ? Math.min(100, Math.round(summary.originalBytes / summary.budgetBytes * 100)) : 0;
      if (fill) fill.style.width = percent + '%';
      fill?.parentElement?.setAttribute('aria-valuenow', String(percent));
    } else {
      usage.textContent = '暂未读到浏览器原图缓存占用';
      if (fill) fill.style.width = '0%';
      fill?.parentElement?.removeAttribute('aria-valuenow');
    }
    const status = folderStatus || { state: 'unsupported', name: '' };
    const text = doc.getElementById('classicFolderStatus');
    const grant = doc.getElementById('classicFolderGrant'), choose = doc.getElementById('classicFolderChoose'), forget = doc.getElementById('classicFolderForget');
    const escape = value => String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
    if (text) text.innerHTML = {
      unsupported: '保存到本地文件夹需要 Chrome 或 Edge 桌面版，当前使用浏览器默认下载。',
      none: '选择一个文件夹后，自动下载的原图会直接保存到这里。',
      granted: `自动下载保存到：<strong>${escape(status.path || status.name)}</strong>` + (status.path ? '' : '<br><span style="opacity:.65">网页看不到文件夹的完整位置，点「填写位置」记下它（如 D:\\AIGC图片下载），以后好找。</span>'),
      prompt: `文件夹「<strong>${escape(status.name)}</strong>」需要重新授权，授权前使用浏览器默认下载。`,
      denied: `文件夹「<strong>${escape(status.name)}</strong>」需要重新授权，授权前使用浏览器默认下载。`,
    }[status.state] || '';
    if (choose) { choose.hidden = status.state === 'unsupported'; choose.textContent = status.state === 'none' ? '选择文件夹' : '更换'; }
    if (grant) grant.hidden = !['prompt', 'denied'].includes(status.state);
    if (forget) forget.hidden = ['none', 'unsupported'].includes(status.state);
    const pathBtn = doc.getElementById('classicFolderPath'); if (pathBtn) { pathBtn.hidden = status.state !== 'granted'; pathBtn.textContent = status.path ? '修改位置' : '填写位置'; }
    const browse = doc.getElementById('classicFolderBrowse'); if (browse) browse.hidden = status.state !== 'granted';
    const help = doc.getElementById('classicDownloadsHelp'); if (help) help.hidden = status.state === 'granted';
  }
  const isMac = /Mac|iPhone|iPad/i.test(root.navigator?.platform || root.navigator?.userAgent || '');
  const shortcut = isMac ? '⌘ + Shift + J' : 'Ctrl + J';
  function modal(label, build) {
    const overlay = doc.createElement('div');
    overlay.className = 'classic-folder-modal'; overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true'); overlay.setAttribute('aria-label', label);
    const box = doc.createElement('div'); box.className = 'classic-folder-modal-box';
    const close = () => { overlay.remove(); doc.removeEventListener('keydown', onKey); cleanup.forEach(fn => fn()); };
    const cleanup = [];
    const onKey = event => { if (event.key === 'Escape') close(); };
    overlay.addEventListener('click', event => { if (event.target === overlay) close(); });
    doc.addEventListener('keydown', onKey);
    build(box, close, fn => cleanup.push(fn));
    overlay.appendChild(box); doc.body.appendChild(overlay);
    return close;
  }
  // How to reach the browser's own downloads, which a page cannot open.
  function openDownloadsHelp() {
    modal('如何打开下载目录', (box, close) => {
      box.innerHTML = '<div class="classic-folder-modal-title">如何打开下载目录</div>'
        + '<ol class="classic-folder-help"><li>按 <kbd></kbd> 打开浏览器的下载列表。</li><li>找到要的图片，点「在文件夹中显示」。</li></ol>'
        + '<div class="classic-folder-modal-note">网页无法替你打开电脑上的文件夹。使用 Chrome 或 Edge 电脑版时，可以在「本地存储」里选择一个保存文件夹，之后就能在网页里直接查看已保存的图片。</div>'
        + '<div class="classic-folder-modal-actions"><button type="button" class="classic-live-action-btn">知道了</button></div>';
      box.querySelector('kbd').textContent = shortcut;
      box.querySelector('.classic-folder-modal-actions button').addEventListener('click', close);
    });
  }
  // The chosen folder's images, listed in the page.
  async function openFolderBrowser() {
    const folder = root.LocalFolderSave;
    const status = await folder?.getStatus?.().catch(() => null);
    if (status?.state !== 'granted') { openDownloadsHelp(); return; }
    modal('已保存的图片', async (box, close, onCleanup) => {
      box.classList.add('wide');
      const head = doc.createElement('div'); head.className = 'classic-folder-modal-head';
      head.innerHTML = '<div><div class="classic-folder-modal-title">已保存的图片</div><div class="classic-folder-modal-note"></div></div><button type="button" class="classic-folder-modal-close" aria-label="关闭">✕</button>';
      head.querySelector('.classic-folder-modal-note').textContent = '文件夹：' + (status.path || status.name) + ' · 最近 60 张';
      head.querySelector('button').addEventListener('click', close);
      const grid = doc.createElement('div'); grid.className = 'classic-folder-grid'; grid.textContent = '正在读取文件夹…';
      const foot = doc.createElement('div'); foot.className = 'classic-folder-modal-note';
      foot.textContent = '网页无法直接打开电脑上的文件夹。要在资源管理器里找到这些文件，请打开' + (status.path ? ' ' + status.path : '你选择的「' + status.name + '」文件夹') + '。';
      box.append(head, grid, foot);
      const items = await folder.listImages(60).catch(() => []);
      const urls = items.map(item => root.URL.createObjectURL(item.file));
      onCleanup(() => urls.forEach(url => root.URL.revokeObjectURL(url)));
      grid.textContent = '';
      if (!items.length) { grid.textContent = '这个文件夹里还没有图片。打开自动下载后生成的原图会保存到这里。'; return; }
      items.forEach((item, index) => {
        const cell = doc.createElement('button'); cell.type = 'button'; cell.className = 'classic-folder-item'; cell.title = item.name;
        const img = doc.createElement('img'); img.src = urls[index]; img.alt = item.name; img.loading = 'lazy';
        const time = doc.createElement('span'); const d = new Date(item.lastModified);
        time.textContent = (d.getMonth() + 1) + '/' + d.getDate() + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
        cell.append(img, time);
        cell.addEventListener('click', () => root.openLightbox?.(urls[index]));
        grid.appendChild(cell);
      });
    });
  }
  root.openClassicFolderBrowser = openFolderBrowser;
  root.openClassicDownloadsHelp = openDownloadsHelp;
  async function run(work) {
    try { root.showSoftToast?.(await work()); }
    catch (error) { if (error?.name !== 'AbortError') root.showSoftToast?.(error?.message || '操作失败，请重试'); }
    await render();
  }
  doc.addEventListener('DOMContentLoaded', () => {
    const folder = root.LocalFolderSave;
    doc.getElementById('classicClearOriginals')?.addEventListener('click', async event => {
      if (!root.confirm('清空本浏览器中所有账号的生成原图缓存？预览、历史记录和下载到电脑的文件会保留。云端已过期且未下载的原图可能无法恢复。')) return;
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await run(async () => `已清理 ${await root.ImageResultStore.clearOriginals()} 张浏览器原图缓存`);
      } finally {
        button.disabled = false;
      }
    });
    doc.getElementById('classicFolderChoose')?.addEventListener('click', () => run(async () => {
      const { remembered } = await folder.chooseFolder();
      return remembered ? '已设置保存文件夹' : '文件夹已设为当前页面的保存位置，刷新后请重新选择';
    }));
    doc.getElementById('classicFolderGrant')?.addEventListener('click', () => run(async () => await folder.requestAccess() ? '已重新授权' : '未获得文件夹授权，将使用浏览器默认下载'));
    doc.getElementById('classicFolderForget')?.addEventListener('click', () => run(async () => {
      await folder.forgetFolder();
      return '已改回浏览器默认下载';
    }));
    folder?.subscribe?.(() => void render());
    doc.getElementById('classicFolderPath')?.addEventListener('click', async () => {
      const status = await folder?.getStatus?.().catch(() => null);
      const input = root.prompt('这个文件夹在电脑上的完整位置（例如 D:\\AIGC图片下载）。只用来提示你，不会上传。', status?.path || '');
      if (input !== null) folder.setPathNote(input);
    });
    doc.getElementById('classicFolderBrowse')?.addEventListener('click', () => void openFolderBrowser());
    doc.getElementById('classicDownloadsHelp')?.addEventListener('click', openDownloadsHelp);
    void render();
  });
  // Refresh when the profile tab is opened.
  const legacySwitch = root.switchTab;
  if (typeof legacySwitch === 'function') root.switchTab = function (name) { const out = legacySwitch.apply(this, arguments); if (String(name) === 'profile') void render(); return out; };
  root.renderClassicStoragePanel = render;
})(window);
