import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import { persist, type PersistStorage } from 'zustand/middleware';
import { ToolMode, AppStatus } from '../../types';
import { useCanvasStore } from './canvasStore';
import { getVideoModelMaxReferenceImages } from '../config/videoModels';
import { isGptImageCompatibleModel } from '../config/imageModels';
import { assetStorage } from '../services/assetStorage';
import type { ImageAssetRef } from '../services/imageAssetTypes';
import { assetRefFromSource } from '../services/imageAssetActions';
import { originalBlobFromSource } from '../services/imageAssetActions';
import { beginLocalRead, deferLocalRecoveryWrite, finishLocalRead, localStoreWritable, mergeRecoveredLocalState, setLocalReadFailed } from '../services/localHydrationSafety';
import { v4 as uuidv4 } from 'uuid';
import { migrateVideoSelectionState, type VideoReferenceItem } from '../utils/videoSelectionMigration';
import type { ImageRouteQuality } from '../config/imageRoutes';
import { imageResultStore } from '../services/imageResultStore';

export interface ReferenceImage {
  id: string; // Unique UI ID
  src: string; // Display URL (can be data URL or blob URL for rendering)
  blob?: Blob; // Direct blob reference (solves CSP issue)
  assetId?: string; // IDB Key (persistent)
  type: 'blob' | 'url';
}

interface SelectionStore {
  // State
  selectedIds: string[];
  toolMode: ToolMode;
  status: AppStatus;
  showLayers: boolean;

  // Control Panel State
  isControlPanelOpen: boolean;
  panelMode: 'IMAGE' | 'VIDEO';
  videoModel: string;
  videoLine: string;
  imageModel: string;

  // Persistent Input State
  prompt: string;
  aspectRatio: string;
  customRatio: string;
  imageSize: string;
  thinkingLevel: string;
  nanoBananaBackground: 'AUTO' | 'OPAQUE' | 'TRANSPARENT';
  nanoBananaWebSearch: boolean;
  mj9Hd: boolean;
  setMj9Hd: (enabled: boolean) => void;
  nanoBananaLayers: boolean;
  quantity: number;
  videoAspectRatio: string;
  videoDuration: string;
  videoResolution: string;
  videoReferenceVideos: VideoReferenceItem[];
  videoHd: boolean;
  videoReferenceMode: 'images' | 'frames';
  videoGenerationMode: 'text' | 'image' | 'reference' | 'first_last' | 'keyframes';
  videoStartFrame: string;
  videoLastFrame: string;
  videoKeyframes: Array<{ image: string; timestamp_s: number }>;
  videoGenerateAudio: boolean;
  videoReferenceUrl: string;
  brushSize: number;
  brushColor: string;
  imageLine: string;
  gptImageQuality: ImageRouteQuality;
  gptImageOutputFormat: 'png' | 'jpeg' | 'webp' | 'gif';
  gptImageComplexity: 'auto' | 'low' | 'medium' | 'high';
  gptGifFrameCount: number;
  gptGifFrameDuration: number;
  gptImageOutputCompression: number | null;
  gptImageModeration: 'auto' | 'low';
  grokReferenceMode: 'stable_fusion' | 'classic_multi';
  autoDownloadOnSuccess: boolean;

  // Context Menu State
  contextMenu: { x: number; y: number; nodeId: string } | null;

  // Lightbox State
  lightboxImage: string | ImageAssetRef | null;

  // Reference Images (for Img2Img)
  referenceImages: ReferenceImage[];

  // Pending Prompt (for history reuse)
  pendingPrompt: string | null;

  // Actions - Selection
  select: (id: string | null, multi: boolean) => void;
  clearSelection: () => void;
  selectAll: (ids: string[]) => void;
  isSelected: (id: string) => boolean;

  // Actions - Tool Mode
  setToolMode: (mode: ToolMode) => void;
  setPanelMode: (mode: 'IMAGE' | 'VIDEO') => void;
  setVideoModel: (model: string) => void;
  setVideoLine: (line: string) => void;
  setImageModel: (model: string) => void;

  // Actions - Inputs
  setPrompt: (prompt: string) => void;
  setAspectRatio: (ratio: string) => void;
  setCustomRatio: (ratio: string) => void;
  setImageSize: (size: string) => void;
  setThinkingLevel: (level: string) => void;
  setNanoBananaBackground: (background: 'AUTO' | 'OPAQUE' | 'TRANSPARENT') => void;
  setNanoBananaWebSearch: (enabled: boolean) => void;
  setNanoBananaLayers: (enabled: boolean) => void;
  setQuantity: (qty: number) => void;
  setVideoAspectRatio: (ratio: string) => void;
  setVideoDuration: (duration: string) => void;
  setVideoResolution: (resolution: string) => void;
  setVideoReferenceVideos: (items: VideoReferenceItem[]) => void;
  addVideoReferenceVideo: (item: VideoReferenceItem) => void;
  removeVideoReferenceVideo: (index: number) => void;
  setVideoHd: (hd: boolean) => void;
  setVideoReferenceMode: (mode: 'images' | 'frames') => void;
  setVideoGenerationMode: (mode: 'text' | 'image' | 'reference' | 'first_last' | 'keyframes') => void;
  setVideoStartFrame: (url: string) => void;
  setVideoLastFrame: (url: string) => void;
  setVideoKeyframes: (items: Array<{ image: string; timestamp_s: number }>) => void;
  setVideoGenerateAudio: (enabled: boolean) => void;
  setVideoReferenceUrl: (url: string) => void;
  setBrushSize: (size: number) => void;
  setBrushColor: (color: string) => void;
  setImageLine: (line: string) => void;
  setGptImageQuality: (quality: ImageRouteQuality) => void;
  setGptImageOutputFormat: (format: 'png' | 'jpeg' | 'webp' | 'gif') => void;
  setGptImageComplexity: (value: 'auto' | 'low' | 'medium' | 'high') => void;
  setGptGifFrameCount: (value: number) => void;
  setGptGifFrameDuration: (value: number) => void;
  setGptImageOutputCompression: (compression: number | null) => void;
  setGptImageModeration: (moderation: 'auto' | 'low') => void;
  setGrokReferenceMode: (mode: 'stable_fusion' | 'classic_multi') => void;
  setAutoDownloadOnSuccess: (enabled: boolean) => void;

  // Actions - Status
  setStatus: (status: AppStatus) => void;

  // Actions - UI
  setShowLayers: (show: boolean) => void;
  toggleLayers: () => void;
  showTooltips: boolean;
  toggleTooltips: () => void;
  setControlPanelOpen: (open: boolean) => void;
  toggleControlPanel: () => void;

  // Actions - Context Menu
  setContextMenu: (menu: { x: number; y: number; nodeId: string } | null) => void;
  closeContextMenu: () => void;

  // Actions - Lightbox
  openLightbox: (src: string | ImageAssetRef) => void;
  closeLightbox: () => void;

  // Actions - Reference Images
  addReferenceImage: (src: string, blob?: Blob) => Promise<void>;
  addReferenceImages: (items: Array<{src: string, blob?: Blob}>, max?: number) => Promise<void>;
  removeReferenceImage: (index: number) => Promise<void>;
  clearReferenceImages: () => Promise<void>;
  setReferenceImages: (images: ReferenceImage[]) => void;
  refreshReferenceUrls: () => Promise<void>;

  // Actions - Pending Prompt
  setPendingPrompt: (prompt: string | null) => void;

  // Actions - API Key (Global)
  apiKey: string;
  setApiKey: (key: string) => void;
}

const parsePersistedSelectionValue = (rawValue: string | null, storageKey: string) => {
  if (!rawValue) return null;

  try {
    const parsed = JSON.parse(rawValue);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (error) {
    console.warn(`[SelectionStore] Failed to parse persisted value for ${storageKey}`, error);
    return null;
  }
};

const isInlineDataUrl = (value?: string | null): boolean =>
  typeof value === 'string' && value.trim().toLowerCase().startsWith('data:');

const isRuntimeObjectUrl = (value?: string | null): boolean =>
  typeof value === 'string' && value.trim().toLowerCase().startsWith('blob:');

const cleanPersistedReferenceUrl = (value?: string | null): string => {
  const url = String(value || '').trim();
  if (!url || isInlineDataUrl(url) || isRuntimeObjectUrl(url)) return '';
  return url.length > 2048 ? '' : url;
};

const sanitizePersistedReferenceImages = (images: ReferenceImage[] = []): ReferenceImage[] =>
  (Array.isArray(images) ? images : [])
    .map((image) => {
      const assetId = String(image?.assetId || '').trim();
      const src = cleanPersistedReferenceUrl(image?.src);
      if (!assetId && !src) return null;
      return {
        id: String(image?.id || uuidv4()),
        src,
        ...(assetId ? { assetId } : {}),
        type: image?.type === 'url' ? 'url' : 'blob',
      };
    })
    .filter((image): image is ReferenceImage => Boolean(image))
    .slice(0, 16);

const partializeSelectionState = (state: SelectionStore) => ({
  apiKey: state.apiKey,
  prompt: state.prompt,
  referenceImages: sanitizePersistedReferenceImages(state.referenceImages),
  videoModel: state.videoModel,
  videoLine: state.videoLine,
  imageModel: state.imageModel,
  aspectRatio: state.aspectRatio,
  customRatio: state.customRatio,
  imageSize: state.imageSize,
  thinkingLevel: state.thinkingLevel,
  nanoBananaBackground: state.nanoBananaBackground,
  nanoBananaWebSearch: state.nanoBananaWebSearch,
  nanoBananaLayers: state.nanoBananaLayers,
  quantity: state.quantity,
  videoAspectRatio: state.videoAspectRatio,
  videoDuration: state.videoDuration,
  videoResolution: state.videoResolution,
  videoReferenceVideos: state.videoReferenceVideos,
  videoHd: state.videoHd,
  videoReferenceMode: state.videoReferenceMode,
  videoGenerationMode: state.videoGenerationMode,
  videoStartFrame: state.videoStartFrame,
  videoLastFrame: state.videoLastFrame,
  videoKeyframes: state.videoKeyframes,
  videoGenerateAudio: state.videoGenerateAudio,
  videoReferenceUrl: state.videoReferenceUrl,
  brushSize: state.brushSize,
  brushColor: state.brushColor,
  panelMode: state.panelMode,
  isControlPanelOpen: state.isControlPanelOpen,
  imageLine: state.imageLine,
  gptImageQuality: state.gptImageQuality,
  gptImageOutputFormat: state.gptImageOutputFormat,
  gptImageComplexity: state.gptImageComplexity,
  gptGifFrameCount: state.gptGifFrameCount,
  gptGifFrameDuration: state.gptGifFrameDuration,
  gptImageOutputCompression: state.gptImageOutputCompression,
  gptImageModeration: state.gptImageModeration,
  grokReferenceMode: state.grokReferenceMode,
  autoDownloadOnSuccess: state.autoDownloadOnSuccess,
});

const selectionPersistStorage: PersistStorage<any> = {
  getItem: (name) => {
    if (typeof window === 'undefined') {
      return null;
    }

    try {
      const rawValue = window.localStorage.getItem(name);
      const parsed = parsePersistedSelectionValue(rawValue, name);
      if (!parsed && rawValue != null) {
        window.localStorage.removeItem(name);
      }
      return parsed;
    } catch (error) {
      console.warn(`[SelectionStore] Failed to read persisted state for ${name}`, error);
      setLocalReadFailed(name);
      return null;
    }
  },
  setItem: (name, value) => {
    if (!localStoreWritable(name)) return;
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
      return;
    }

    try {
      window.localStorage.setItem(name, JSON.stringify(value));
    } catch (error) {
      console.warn(`[SelectionStore] Failed to persist state for ${name}`, error);
    }
  },
  removeItem: (name) => {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
      return;
    }

    try {
      window.localStorage.removeItem(name);
    } catch (error) {
      console.warn(`[SelectionStore] Failed to clear persisted state for ${name}`, error);
    }
  },
};

export const useSelectionStore = create<SelectionStore>()(
  persist(
    immer((set, get) => ({
      // Initial State
      selectedIds: [],
      toolMode: ToolMode.SELECT,
      status: AppStatus.IDLE,
      showLayers: true,
      showTooltips: true,
      isControlPanelOpen: true,
      panelMode: 'IMAGE',
      contextMenu: null,
      lightboxImage: null,
      referenceImages: [],
      pendingPrompt: null,
      apiKey: '', // Must be manually set by user
      videoModel: 'gemini-omni-flash',
      videoLine: 'line1',
      imageModel: 'nano-banana',
      
      // Default Input State
      prompt: '',
      aspectRatio: '16:9',
      customRatio: '',
      imageSize: '2k',
      thinkingLevel: 'none',
      nanoBananaBackground: 'AUTO',
      nanoBananaWebSearch: false,
      mj9Hd: false,
      nanoBananaLayers: false,
      quantity: 1,
      videoAspectRatio: '16:9',
      videoDuration: '4',
      videoResolution: '720p',
      videoReferenceVideos: [],
      videoHd: false,
      videoReferenceMode: 'images',
      videoGenerationMode: 'text',
      videoStartFrame: '',
      videoLastFrame: '',
      videoKeyframes: [],
      videoGenerateAudio: true,
      videoReferenceUrl: '',
      brushSize: 40,
      brushColor: '#A855F7', // Purple default
      imageLine: 'line1',
      gptImageQuality: 'auto',
      gptImageOutputFormat: 'png',
      gptImageComplexity: 'auto',
      gptGifFrameCount: 9,
      gptGifFrameDuration: 200,
      gptImageOutputCompression: null,
      gptImageModeration: 'auto',
      grokReferenceMode: 'stable_fusion',
      autoDownloadOnSuccess: true,

      // Actions - Selection
      select: (id, multi) =>
        set((state) => {
          state.contextMenu = null;

          if (id === null) {
            state.selectedIds = [];
            return;
          }

          // Group Auto-Select Logic
          let idsToSelect = [id];
          if (id !== null) {
              const nodes = useCanvasStore.getState().nodes;
              const targetNode = nodes.find((n: any) => n.id === id);
              if (targetNode?.groupId) {
                  idsToSelect = nodes.filter((n: any) => n.groupId === targetNode.groupId).map((n: any) => n.id);
              }
          }

          if (multi) {
             let newSelected = [...state.selectedIds];
             const isTargetSelected = state.selectedIds.includes(id);
             
             if (isTargetSelected) {
                  // Deselect the group
                  newSelected = newSelected.filter(sid => !idsToSelect.includes(sid));
             } else {
                  // Select the group (add unique)
                  idsToSelect.forEach(sid => {
                      if (!newSelected.includes(sid)) newSelected.push(sid);
                  });
             }
             state.selectedIds = newSelected;
          } else {
            // Normal click without shift/ctrl
            // If the clicked node is already selected and there are multiple selected,
            // standard behavior is to just keep it selected or reduce to only it.
            // Let's reduce to only this group.
            state.selectedIds = idsToSelect;
          }
        }),
        
      clearSelection: () =>
        set((state) => {
          state.selectedIds = [];
        }),

      selectAll: (ids) =>
        set((state) => {
          state.selectedIds = ids;
        }),

      isSelected: (id) => get().selectedIds.includes(id),

      // Actions - Inputs
      setPrompt: (val) => set(state => { state.prompt = val; }),
      setAspectRatio: (val) => set(state => { state.aspectRatio = val; }),
      setCustomRatio: (val) => set(state => { state.customRatio = val; }),
      setImageSize: (val) => set(state => { state.imageSize = val; }),
      setThinkingLevel: (val) => set(state => { state.thinkingLevel = val; }),
      setNanoBananaBackground: (val) => set(state => { state.nanoBananaBackground = val; }),
      setNanoBananaWebSearch: (enabled) => set(state => { state.nanoBananaWebSearch = enabled; }),
      setMj9Hd: (enabled) => set(state => { state.mj9Hd = enabled; }),
      setNanoBananaLayers: (val) => set(state => { state.nanoBananaLayers = val; }),
      setQuantity: (val) => set(state => {
        state.quantity = [1, 2, 4, 8, 16].includes(Number(val)) ? Number(val) : 1;
      }),
      setVideoAspectRatio: (val) => set(state => { state.videoAspectRatio = val; }),
      setVideoDuration: (val) => set(state => { state.videoDuration = val; }),
      setVideoResolution: (val) => set(state => { state.videoResolution = val; state.videoHd = val === '1080p'; }),
      setVideoReferenceVideos: (items) => set(state => { state.videoReferenceVideos = items; state.videoReferenceUrl = items[0]?.url || ''; }),
      addVideoReferenceVideo: (item) => set(state => { state.videoReferenceVideos.push(item); state.videoReferenceUrl = state.videoReferenceVideos[0]?.url || ''; }),
      removeVideoReferenceVideo: (index) => set(state => { state.videoReferenceVideos.splice(index, 1); state.videoReferenceUrl = state.videoReferenceVideos[0]?.url || ''; }),
      setVideoHd: (val) => set(state => { state.videoHd = val; state.videoResolution = val ? '1080p' : '720p'; }),
      setVideoReferenceMode: (val) => set(state => { state.videoReferenceMode = val; }),
      setVideoGenerationMode: (val) => set(state => { state.videoGenerationMode = val; }),
      setVideoStartFrame: (val) => set(state => { state.videoStartFrame = val; }),
      setVideoLastFrame: (val) => set(state => { state.videoLastFrame = val; }),
      setVideoKeyframes: (val) => set(state => { state.videoKeyframes = val.slice(0, 4); }),
      setVideoGenerateAudio: (val) => set(state => { state.videoGenerateAudio = val; }),
      setVideoReferenceUrl: (val) => set(state => {
        state.videoReferenceUrl = val;
        state.videoReferenceVideos = val ? [{ url: val }] : [];
      }),
      setBrushSize: (val) => set(state => { state.brushSize = val; }),
      setBrushColor: (val) => set(state => { state.brushColor = val; }),
      setImageLine: (val) => set(state => { state.imageLine = val; }),
      setGptImageQuality: (val) => set(state => { state.gptImageQuality = val; }),
      setGptImageOutputFormat: (val) => set(state => { state.gptImageOutputFormat = val; }),
      setGptImageComplexity: (val) => set(state => { state.gptImageComplexity = val; }),
      setGptGifFrameCount: (val) => set(state => { state.gptGifFrameCount = val; }),
      setGptGifFrameDuration: (val) => set(state => { state.gptGifFrameDuration = val; }),
      setGptImageOutputCompression: (val) => set(state => { state.gptImageOutputCompression = val; }),
      setGptImageModeration: (val) => set(state => { state.gptImageModeration = val; }),
      setGrokReferenceMode: (val) => set(state => { state.grokReferenceMode = val; }),
      setAutoDownloadOnSuccess: (val) => { imageResultStore.setAutoDownloadPreference(val); set(state => { state.autoDownloadOnSuccess = val; }); },

      toggleControlPanel: () =>
        set((state) => {
          state.isControlPanelOpen = !state.isControlPanelOpen;
        }),

      setPanelMode: (mode) =>
        set((state) => {
          state.panelMode = mode;
        }),

      // Actions - Tool Mode
      setToolMode: (mode) =>
        set((state) => {
          state.toolMode = mode;
          if (mode === ToolMode.VIDEO) {
              state.panelMode = 'VIDEO';
              state.isControlPanelOpen = true; // Auto-open panel
          } else if (mode === ToolMode.GENERATE) {
              state.panelMode = 'IMAGE';
              state.isControlPanelOpen = true; // Auto-open panel
          } else if (mode === ToolMode.INPAINT || mode === ToolMode.UPSCALE) {
              state.panelMode = 'IMAGE';
              state.isControlPanelOpen = true;
          }
        }),

      // Actions - Status
      setStatus: (status) =>
        set((state) => {
          state.status = status;
        }),

      // Actions - UI
      setShowLayers: (show) =>
        set((state) => {
          state.showLayers = show;
        }),

      toggleLayers: () =>
        set((state) => {
          state.showLayers = !state.showLayers;
        }),
      
      toggleTooltips: () =>
        set((state) => {
          state.showTooltips = !state.showTooltips;
        }),
      
      setControlPanelOpen: (open) =>
        set((state) => {
          state.isControlPanelOpen = open;
        }),

      // Actions - Context Menu
      setContextMenu: (menu) =>
        set((state) => {
          state.contextMenu = menu;
          if (menu && !state.selectedIds.includes(menu.nodeId)) {
            state.selectedIds = [menu.nodeId];
          }
        }),

      closeContextMenu: () =>
        set((state) => {
          state.contextMenu = null;
        }),

      // Actions - Lightbox
      openLightbox: (src) =>
        set((state) => {
          state.lightboxImage = typeof src === 'string' && !/\.mp4|format=mp4/i.test(src) ? assetRefFromSource(src) : src;
          state.contextMenu = null;
        }),

      closeLightbox: () =>
        set((state) => {
          state.lightboxImage = null;
        }),

      // Actions - Video Model
      setVideoModel: (model) =>
        set((state) => {
          state.videoModel = model;
          if (model === 'omni_flash-10s') {
            state.videoDuration = '10';
            state.videoResolution = '720p';
            state.videoHd = false;
            state.videoGenerateAudio = true;
            if (state.videoGenerationMode === 'keyframes') state.videoGenerationMode = 'text';
          }
        }),
      setVideoLine: (line) =>
        set((state) => {
          state.videoLine = line;
        }),

      // Actions - Image Model
      setImageModel: (model) =>
        set((state) => {
          state.imageModel = model;
        }),

      // Actions - Reference Images
      addReferenceImage: async (src, blob?: Blob) => {
           let assetId: string | undefined = undefined;
           let actualBlob: Blob | undefined = blob;
           
           // If blob is not provided but we have a data URL, convert it
           if (!actualBlob) {
               try {
                  actualBlob = await originalBlobFromSource(src);
               } catch (e) {
                   console.error("Failed to convert data URL to blob", e);
               }
           }

           // Store blob in assetStorage
           if (actualBlob) {
               try {
                  assetId = await assetStorage.storeBlob(actualBlob);
               } catch (e) {
                   console.error("Failed to store reference blob", e);
               }
           }

           set((state) => {
              let max = 10;
              const isVideoMode = state.panelMode === 'VIDEO' || state.toolMode === ToolMode.VIDEO;
              if (isVideoMode) {
                   max = getVideoModelMaxReferenceImages(state.videoModel);
               } else if (isGptImageCompatibleModel(state.imageModel)) {
                   max = 16;
              }

              if (state.referenceImages.length < max) {
                state.referenceImages.push({
                    id: uuidv4(),
                    src: assetId ? (/^(blob:|data:|asset:)/i.test(src) ? '' : src) : src,
                    blob: assetId ? undefined : actualBlob,
                    assetId: assetId,
                    type: assetId ? 'blob' : 'url'
                });
              }
           });
      },

      addReferenceImages: async (items: Array<{src: string, blob?: Blob}>, max) => {
           const processedItems: ReferenceImage[] = await Promise.all(items.map(async (item) => {
               let assetId: string | undefined = undefined;
               let actualBlob: Blob | undefined = item.blob;
               
               // If blob not provided but it's a data URL, convert it
               if (!actualBlob && item.src.startsWith('data:image')) {
                   try {
                       const res = await fetch(item.src);
                       actualBlob = await res.blob();
                   } catch (e) {
                       console.error("Failed to convert data URL", e);
                   }
               }
               
               // Store blob in assetStorage
               if (actualBlob) {
                   try {
                       assetId = await assetStorage.storeBlob(actualBlob);
                   } catch (e) {
                       console.error("Failed to store reference blob", e);
                   }
               }
               
               return {
                   id: uuidv4(),
                   src: assetId ? (/^(blob:|data:|asset:)/i.test(item.src) ? '' : item.src) : item.src,
                   blob: assetId ? undefined : actualBlob,
                   assetId: assetId,
                   type: assetId ? 'blob' : 'url'
               };
           }));

           set((state) => {
              let limit = max;
              if (limit === undefined) {
                   limit = 10;
                   const isVideoMode = state.panelMode === 'VIDEO' || state.toolMode === ToolMode.VIDEO;
                   if (isVideoMode) {
                       limit = getVideoModelMaxReferenceImages(state.videoModel);
                    } else if (isGptImageCompatibleModel(state.imageModel)) {
                       limit = 16;
                   }
              }
              
              const remaining = limit - state.referenceImages.length;
              if (remaining > 0) {
                 const toAdd = processedItems.slice(0, remaining);
                 state.referenceImages.push(...toAdd);
              }
           });
      },

      removeReferenceImage: async (index) => {
          const item = get().referenceImages[index];
          // Shared originals may still be referenced by canvas/history/undo.
          
          set((state) => {
            state.referenceImages.splice(index, 1);
          });
      },

      clearReferenceImages: async () => {
          const items = get().referenceImages;
          // Central maintenance collects all references before deleting assets.
          
          set((state) => {
            state.referenceImages = [];
          });
      },

      setReferenceImages: (images) =>
        set((state) => {
          state.referenceImages = images;
        }),
      
      // Hydration Helper
      // Preview consumers resolve IDs without retaining original URLs in the store.
      refreshReferenceUrls: async () => {},

      // Actions - Pending Prompt
      setPendingPrompt: (prompt) =>
        set((state) => {
          state.pendingPrompt = prompt;
        }),

      // Actions - API Key
      setApiKey: (key) =>
        set((state) => {
          state.apiKey = key;
        }),
    })),
    {
      name: 'selection-storage', // Key in localStorage
      storage: selectionPersistStorage,
      onRehydrateStorage: state => {
        const name = 'selection-storage';
        beginLocalRead(name, state);
        return (merged, error) => {
          if (finishLocalRead(name, error) && merged) {
            deferLocalRecoveryWrite(name, () => selectionPersistStorage.setItem(name, {
              state: partializeSelectionState(useSelectionStore.getState()), version: 0,
            }));
          }
        };
      },
      partialize: partializeSelectionState,
      merge: (persistedState, currentState) => {
        if (!persistedState) return {...currentState,autoDownloadOnSuccess:imageResultStore.getAutoDownloadPreference(true)};
        const persisted = migrateVideoSelectionState((persistedState || {}) as Record<string, unknown>) as Partial<SelectionStore>;
        return mergeRecoveredLocalState('selection-storage', {
          ...currentState,
          ...persisted,
          autoDownloadOnSuccess:imageResultStore.getAutoDownloadPreference(persisted.autoDownloadOnSuccess !== false),
          referenceImages: sanitizePersistedReferenceImages(persisted?.referenceImages || []),
          videoReferenceMode: persisted?.videoReferenceMode === 'frames' ? 'frames' : 'images',
          videoGenerationMode: ['text', 'image', 'reference', 'first_last', 'keyframes'].includes(String(persisted?.videoGenerationMode)) ? persisted?.videoGenerationMode as any : 'text',
          videoStartFrame: String(persisted?.videoStartFrame || ''),
          videoLastFrame: String(persisted?.videoLastFrame || ''),
          videoKeyframes: Array.isArray(persisted?.videoKeyframes) ? persisted.videoKeyframes.slice(0, 4) : [],
          videoGenerateAudio: persisted?.videoGenerateAudio !== false,
          videoReferenceUrl: String(persisted.videoReferenceVideos?.[0]?.url || '').trim(),
          videoHd: persisted.videoResolution === '1080p',
          videoResolution: String(persisted.videoResolution || '720p'),
          videoReferenceVideos: Array.isArray(persisted.videoReferenceVideos) ? persisted.videoReferenceVideos : [],
        }, currentState, ['referenceImages']);
      },
    }
  )
);

if(typeof window !== 'undefined') {
  const syncAutoDownload=()=>{
    const enabled=imageResultStore.getAutoDownloadPreference(useSelectionStore.getState().autoDownloadOnSuccess);
    if(enabled!==useSelectionStore.getState().autoDownloadOnSuccess)useSelectionStore.setState({autoDownloadOnSuccess:enabled});
  };
  window.addEventListener('image-auto-download-change',syncAutoDownload);
  window.addEventListener('storage',event=>{if(event.key==='image-auto-download-v1')syncAutoDownload();});
}
