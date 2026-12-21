import { openMj9 } from '../src/services/mj9';
import React, { useEffect, useMemo, useRef } from 'react';
import { isGptImageAnimationRoute } from '../src/config/gptImageAnimation';
import { useSelectionStore } from '../src/store/selectionStore';
import DropUpSelect from './DropUpSelect';
import ModelSelector from './ModelSelector';
import ImageModelIcon from './ImageModelIcon';
import CoinIcon from './CoinIcon';
import { TransferModeToggle } from '../src/components/StorageModeSelector';
import {
  DEFAULT_IMAGE_MODEL_ID,
  getDefaultImageSizeForModel,
  getImageModelById,
  getImageModelExtraAspectRatios,
  getHiggsfieldImageOptions,
  getImageModelOptions,
  getImageModelSizeOptions,
  getNormalizedImageSizeForModel,
  isGptImageCompatibleModel,
  isMidjourneyImageModel,
  MIDJOURNEY_ASPECT_RATIOS,
  shouldShowImageSizeSelector,
} from '../src/config/imageModels';
import {
  canUseDirectUserApiKeyForImageModel,
  getDefaultImageRouteQuality,
  getLowestCostImageRouteForModel,
  getImageRouteEstimatedPointCost,
  getImageRoutePointCost,
  getImageRouteOptions,
  getImageRouteSizeOptions,
  getImageRoutesByModelFamily,
  getImageRouteSupportedQualities,
  getSelectedImageRoute,
} from '../src/config/imageRoutes';
import type { ImageRouteQuality } from '../src/config/imageRoutes';
import { useImageRouteCatalog } from '../src/hooks/useImageRouteCatalog';
import { useImageModelCatalog } from '../src/hooks/useImageModelCatalog';

const BASE_RATIO_OPTIONS = [
  { label: '智能', value: 'Smart' },
  { label: '自定义', value: 'Custom' },
  { label: '1:1', value: '1:1' },
  { label: '16:9', value: '16:9' },
  { label: '9:16', value: '9:16' },
  { label: '4:3', value: '4:3' },
  { label: '3:4', value: '3:4' },
  { label: '3:2', value: '3:2' },
  { label: '2:3', value: '2:3' },
  { label: '21:9', value: '21:9' },
  { label: '9:21', value: '9:21' },
  { label: '5:4', value: '5:4' },
];

interface ImageFormConfigProps {
  restrictToDirectKeyCompatible?: boolean;
  referenceImageCount?: number;
}

export const ImageFormConfig: React.FC<ImageFormConfigProps> = ({
  restrictToDirectKeyCompatible = false,
  referenceImageCount = 0,
}) => {
  const { catalog: routeCatalog } = useImageRouteCatalog();
  const { catalog: modelCatalog } = useImageModelCatalog();

  const {
    aspectRatio,
    setAspectRatio,
    customRatio,
    setCustomRatio,
    imageSize,
    setImageSize,
    thinkingLevel,
    setThinkingLevel,
    nanoBananaBackground,
    setNanoBananaBackground,
    nanoBananaWebSearch,
    setNanoBananaWebSearch,
    nanoBananaLayers, mj9Hd, setMj9Hd,
    setNanoBananaLayers,
    referenceImages,
    quantity,
    setQuantity,
    imageModel,
    setImageModel,
    imageLine,
    setImageLine,
    gptImageQuality,
    setGptImageQuality,
    gptImageOutputFormat, setGptImageOutputFormat,
    gptImageComplexity, setGptImageComplexity,
    gptGifFrameCount, setGptGifFrameCount,
    gptGifFrameDuration, setGptGifFrameDuration,
    autoDownloadOnSuccess,
    setAutoDownloadOnSuccess,
  } = useSelectionStore();
  const lastAutoPricedModelRef = useRef<string | null>(null);

  const visibleImageModels = useMemo(
    () =>
      getImageModelOptions().filter((model) =>
        model.isActive !== false &&
        (restrictToDirectKeyCompatible ? canUseDirectUserApiKeyForImageModel(model.id) : true),
      ),
    [restrictToDirectKeyCompatible, modelCatalog],
  );

  const currentModel =
    visibleImageModels.find((model) => model.id === imageModel) ||
    visibleImageModels[0] ||
    getImageModelById(imageModel);

  const availableRoutes = useMemo(
    () =>
      getImageRoutesByModelFamily(currentModel.routeFamily).filter((route) => {
        if (route.isActive === false) return false;
        return restrictToDirectKeyCompatible ? route.allowUserApiKeyWithoutLogin === true : true;
      }),
    [currentModel.routeFamily, restrictToDirectKeyCompatible, routeCatalog],
  );

  const imageRouteOptions = useMemo(
    () =>
      getImageRouteOptions(currentModel.id, {
        preferCompatibleFirst: restrictToDirectKeyCompatible,
        recommendCompatible: restrictToDirectKeyCompatible,
        directKeyOnly: restrictToDirectKeyCompatible,
      }),
    [currentModel.id, restrictToDirectKeyCompatible, routeCatalog],
  );

  const rawSizeOptions = getImageModelSizeOptions(currentModel.id);
  const baseSizeOptions = rawSizeOptions;
  const normalizedSize = getNormalizedImageSizeForModel(currentModel.id, imageSize);
  const showLineSelector = availableRoutes.length > 1;
  const showSizeSelector = shouldShowImageSizeSelector(currentModel.id);
  const isGptImage2 = isGptImageCompatibleModel(currentModel.id);
  const isNanoBanana3 = currentModel.id === 'nano-banana-3';
  const showQualitySelector = isGptImage2 && !currentModel.id.toLowerCase().startsWith('seedream-');
  const selectedRoute = getSelectedImageRoute(currentModel.id, imageLine);
  const showRouteKNanoBanana3 = isNanoBanana3 && selectedRoute.line === 'routek';
  const nanoBananaThinkingLevels = showRouteKNanoBanana3 ? ['MINIMAL', 'MEDIUM', 'HIGH'] : ['LOW', 'MEDIUM', 'HIGH'];
  const nanoBananaThinkingLevel = nanoBananaThinkingLevels.includes(String(thinkingLevel).toUpperCase())
    ? String(thinkingLevel).toUpperCase()
    : 'MEDIUM';
  const sizeOptions = getImageRouteSizeOptions(selectedRoute, baseSizeOptions);
  const effectiveSize = sizeOptions.includes(normalizedSize)
    ? normalizedSize
    : sizeOptions[0] || getDefaultImageSizeForModel(currentModel.id);
  const canUseNanoBananaLayers = isNanoBanana3 && effectiveSize !== '8k' && referenceImages.length > 0;
  const isV9 = currentModel.id === 'midjourney-v9';
  const hdPrice = selectedRoute.mj9Prices?.hd || 0;
  const currentUnitCost = isV9 ? (mj9Hd && hdPrice ? hdPrice : selectedRoute.pointCost || 0) : getImageRoutePointCost(selectedRoute, effectiveSize, {
    layers: nanoBananaLayers && canUseNanoBananaLayers,
  });
  const currentTotalCost = currentUnitCost * Math.max(1, Number(quantity || 1));
  const isHiggsfield = getHiggsfieldImageOptions(currentModel.id) !== null;
  const isMetaso = selectedRoute.transport === 'metaso-image';
  const isMidjourney = isMidjourneyImageModel(currentModel.id);
  const supportedQualities = useMemo(
    () => getImageRouteSupportedQualities(selectedRoute),
    [selectedRoute],
  );
  const defaultQuality = getDefaultImageRouteQuality(selectedRoute);
  const gptQualityOptions = useMemo(() => {
    const labels: Record<ImageRouteQuality, string> = {
      auto: '自动',
      low: '低',
      medium: '中',
      high: '高',
      xhigh: '超高',
      max: '最高',
      '0.25': '0.25', '0.5': '0.5', '1': '1（标准）', '2': '2',
    };
    return supportedQualities.map((value) => ({ value, label: labels[value] }));
  }, [supportedQualities]);

  useEffect(() => {
    if (visibleImageModels.length === 0) return;
    if (visibleImageModels.some((model) => model.id === imageModel)) return;
    setImageModel(visibleImageModels[0]?.id || DEFAULT_IMAGE_MODEL_ID());
  }, [imageModel, setImageModel, visibleImageModels]);

  useEffect(() => {
    if (normalizedSize === imageSize) return;
    setImageSize(normalizedSize || getDefaultImageSizeForModel(currentModel.id));
  }, [currentModel.id, imageSize, normalizedSize, setImageSize]);

  useEffect(() => {
    if (sizeOptions.includes(normalizedSize)) return;
    setImageSize(effectiveSize);
  }, [effectiveSize, normalizedSize, setImageSize, sizeOptions]);

  useEffect(() => {
    if (availableRoutes.length === 0) return;
    if (availableRoutes.some((route) => route.line === imageLine)) return;
    const defaultRoute = isMidjourney ? availableRoutes.find(route => route.isDefaultRoute) : null;
    const cheapestRoute = defaultRoute || getLowestCostImageRouteForModel(currentModel.id, normalizedSize, {
      directKeyOnly: restrictToDirectKeyCompatible,
    });
    setImageLine((cheapestRoute || availableRoutes[0]).line);
  }, [
    availableRoutes,
    currentModel.id,
    imageLine,
    isMidjourney,
    normalizedSize,
    restrictToDirectKeyCompatible,
    setImageLine,
  ]);

  useEffect(() => {
    if (!supportedQualities.includes(gptImageQuality)) {
      setGptImageQuality(defaultQuality);
    }
  }, [defaultQuality, gptImageQuality, setGptImageQuality, supportedQualities]);

  useEffect(() => {
    if (isNanoBanana3 && effectiveSize === '8k' && nanoBananaLayers) {
      setNanoBananaLayers(false);
    }
  }, [effectiveSize, isNanoBanana3, nanoBananaLayers, setNanoBananaLayers]);

  useEffect(() => {
    if (availableRoutes.length === 0) return;
    if (lastAutoPricedModelRef.current === currentModel.id) return;
    lastAutoPricedModelRef.current = currentModel.id;
    if (isMidjourney) return;
    const cheapestRoute = getLowestCostImageRouteForModel(currentModel.id, normalizedSize, {
      directKeyOnly: restrictToDirectKeyCompatible,
    });
    if (cheapestRoute && cheapestRoute.line !== imageLine) {
      setImageLine(cheapestRoute.line);
    }
  }, [
    availableRoutes.length,
    currentModel.id,
    imageLine,
    isMidjourney,
    normalizedSize,
    restrictToDirectKeyCompatible,
    setImageLine,
  ]);

  const ratioOptions = useMemo(() => {
    const extraRatios = getImageModelExtraAspectRatios(currentModel.id).map((value) => ({
      label: value,
      value,
    }));
    if (isHiggsfield || isMetaso) return extraRatios;
    const includeCustom = currentModel.supportsCustomRatio !== false;
    const merged = includeCustom
      ? [...BASE_RATIO_OPTIONS, ...extraRatios]
      : [
          ...BASE_RATIO_OPTIONS.filter((option) => option.value !== 'Custom'),
          ...extraRatios,
        ];

    return merged.filter(
      (option, index) =>
        merged.findIndex((item) => item.value === option.value) === index &&
        (!isMidjourney || MIDJOURNEY_ASPECT_RATIOS.includes(option.value) || (isV9 && ['Smart', '9:21'].includes(option.value))),
    );
  }, [currentModel.id, currentModel.supportsCustomRatio, isHiggsfield, isMetaso]);

  useEffect(() => {
    if (!isHiggsfield && !isMetaso && !isV9) return;
    if (!ratioOptions.some(option => option.value === aspectRatio)) setAspectRatio('1:1');
    if (isHiggsfield && quantity !== 1 && quantity !== 4) setQuantity(1);
  }, [isHiggsfield, isMetaso, isV9, ratioOptions, aspectRatio, quantity, setAspectRatio, setQuantity]);

  const gridClass =
    currentModel.panelLayout === 'nano-banana'
      ? 'grid-cols-[1.15fr_1fr_1.15fr_0.9fr] gap-1.5'
      : currentModel.panelLayout === 'compact'
        ? 'grid-cols-2 gap-2'
        : 'grid-cols-[1.15fr_1fr_1fr] gap-2';

  const modelOptions = useMemo(
    () =>
      visibleImageModels.map((model) => {
        const modelSize = getNormalizedImageSizeForModel(model.id, imageSize);
        const cheapestRoute = getLowestCostImageRouteForModel(model.id, modelSize, {
          directKeyOnly: restrictToDirectKeyCompatible,
        });
        const displayCost = cheapestRoute
          ? getImageRoutePointCost(cheapestRoute, modelSize)
          : model.selectorCost;

        return {
          value: model.id,
          label: model.label,
          cost: displayCost,
          icon: <ImageModelIcon modelId={model.id} iconKind={model.iconKind} variant="selector" />,
        };
      }),
    [imageSize, restrictToDirectKeyCompatible, visibleImageModels, routeCatalog],
  );

  if (visibleImageModels.length === 0) {
    return (
      <div className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-xs leading-6 text-gray-400">
        当前没有可用于直连 API Key 的图像模型。
      </div>
    );
  }

  return (
    <>
      <div className="mb-2">
        <label className="mb-1 block text-[10px] text-gray-500">图像模型</label>
        <ModelSelector
          dropUp
          value={currentModel.id}
          onChange={(value) => {
            setImageModel(value);
            const nextSize = getNormalizedImageSizeForModel(value, imageSize);
            const cheapestRoute = getLowestCostImageRouteForModel(value, nextSize, {
              directKeyOnly: restrictToDirectKeyCompatible,
            });
            if (cheapestRoute) {
              setImageLine(cheapestRoute.line);
            }
          }}
          options={modelOptions}
        />
      </div>

      <div className={`grid ${gridClass}`}>
        <div>
          <label className="mb-1 block text-[10px] text-gray-500">画面比例</label>
          <DropUpSelect
            value={aspectRatio}
            onChange={(value) => setAspectRatio(value)}
            options={ratioOptions}
            showRectMarker
          />
          {aspectRatio === 'Custom' && currentModel.supportsCustomRatio !== false && (
            <div className="mt-1 flex items-center gap-1">
              <input
                type="text"
                value={customRatio}
                onChange={(event) => setCustomRatio(event.target.value)}
                placeholder="16:9"
                className="w-full rounded border border-gray-700 bg-gray-900 px-1 py-1 text-[10px] text-white"
              />
            </div>
          )}
        </div>

        {showSizeSelector && (
          <div>
            <label className="mb-1 block text-[10px] text-gray-500">画质尺寸</label>
            <DropUpSelect
              value={effectiveSize}
              onChange={(value) => setImageSize(value)}
              options={sizeOptions.map((value) => ({
                value,
                label: value.toUpperCase(),
              }))}
            />
          </div>
        )}

        {showLineSelector && (
          <div>
            <label className="mb-1 block text-[10px] text-gray-500">线路</label>
            <DropUpSelect
              value={imageLine}
              onChange={(value) => setImageLine(value)}
              options={imageRouteOptions}
            />
            {restrictToDirectKeyCompatible && (
              <div className="mt-1 text-[10px] leading-4 text-cyan-300">
                此处仅展示支持直连 API Key 的线路。
              </div>
            )}
          </div>
        )}

        {showQualitySelector && (
          <div>
            <label className="mb-1 block text-[10px] text-gray-500">质量</label>
            <DropUpSelect
              value={gptImageQuality}
              onChange={(value) =>
                setGptImageQuality(value as ImageRouteQuality)
              }
              options={gptQualityOptions}
            />
          </div>
        )}

        <div>
          <label className="mb-1 block text-[10px] text-gray-500">{isMidjourney ? '组数' : '数量'}</label>
          <DropUpSelect
            value={String(quantity)}
            onChange={(value) => setQuantity(parseInt(value, 10))}
            options={(isHiggsfield ? ['1', '4'] : ['1', '2', '4', '8', '16']).map(value => ({ value, label: value }))}
          />
        </div>
      </div>

      {isV9 && (
        <section className="mt-3 space-y-2 text-xs text-gray-300">
          <div className="flex items-center gap-2">
            <select aria-label="V9 生成模式" className="min-w-0 flex-1 rounded-md border border-gray-600 bg-gray-800 p-2"
              value={mj9Hd && hdPrice ? 'hd' : 'standard'} onChange={e => setMj9Hd(e.target.value === 'hd')}>
              <option value="standard">标准 · {selectedRoute.pointCost} 金币 / 组</option>
              <option value="hd" disabled={!hdPrice}>HD · {hdPrice ? hdPrice + ' 金币 / 组' : '未开放'}</option>
            </select>
            <button type="button" className="rounded-md border border-gray-600 px-3 py-2 hover:bg-white/10" onClick={() => openMj9()}>V9 历史</button>
          </div>
          <p className="leading-5 text-gray-400">每组先出 4 张 1K 图，可直接下载。HD 可提取 2K 高清原图。4K 放大和生成相似图片等操作按按钮标价计费。</p>
        </section>
      )}
      {isNanoBanana3 && (
        <div className="mt-2 grid grid-cols-[1fr_1fr_auto_auto] items-end gap-2">
          <div>
            <label className="mb-1 block text-[10px] text-gray-500">背景</label>
            <DropUpSelect
              value={nanoBananaBackground}
              onChange={(value) => setNanoBananaBackground(value as typeof nanoBananaBackground)}
              options={[
                { value: 'AUTO', label: '自动' },
                { value: 'OPAQUE', label: '不透明' },
                { value: 'TRANSPARENT', label: '透明' },
              ]}
            />
          </div>
          <div>
            <label className="mb-1 block text-[10px] text-gray-500">推理强度</label>
            <DropUpSelect
              value={nanoBananaThinkingLevel}
              onChange={(value) => setThinkingLevel(value)}
              options={nanoBananaThinkingLevels.map((value) => ({ value, label: value }))}
            />
          </div>
          <label className="flex min-h-9 items-center gap-1.5 whitespace-nowrap text-[11px] text-gray-400">
            <input type="checkbox" aria-label="网页搜索" checked={nanoBananaWebSearch} onChange={(event) => setNanoBananaWebSearch(event.target.checked)} className="h-3.5 w-3.5 accent-blue-500" />
            网页搜索
          </label>
          <label className="flex min-h-9 items-center gap-1.5 whitespace-nowrap text-[11px] text-gray-400">
            <input
              type="checkbox"
              aria-label="分层输出"
              checked={nanoBananaLayers && canUseNanoBananaLayers}
              disabled={!canUseNanoBananaLayers}
              onChange={(event) => setNanoBananaLayers(event.target.checked)}
              className="h-3.5 w-3.5 accent-blue-500"
            />
            分层
          </label>
        </div>
      )}

      <div className="mt-2 flex items-center justify-between gap-2">
        <TransferModeToggle supported={!isV9 && selectedRoute.resultKind === 'url'} />
        <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-[11px] text-gray-400" title="生成成功后保存到浏览器默认下载目录">
          <input
            type="checkbox"
            checked={autoDownloadOnSuccess}
            onChange={(event) => setAutoDownloadOnSuccess(event.target.checked)}
            className="h-3.5 w-3.5 accent-blue-500"
          />
          自动下载
        </label>
      </div>

      <div className="mt-3 rounded-xl border border-yellow-400/[0.18] bg-yellow-400/[0.06] px-3 py-2.5">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[10px] text-gray-400">当前配置消耗</div>
            <div className="mt-0.5 truncate text-[11px] text-gray-500">
              {currentModel.label} / {selectedRoute.label} / {isMidjourney ? `${quantity} 组` : `${effectiveSize.toUpperCase()} / ${quantity} 张`}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 rounded-lg border border-yellow-400/20 bg-black/20 px-2.5 py-1.5 text-sm font-semibold text-yellow-300">
            <CoinIcon size={15} />
            {currentTotalCost.toFixed(1)}
          </div>
        </div>
        <div className="mt-2 text-[10px] leading-4 text-gray-500">
          {isMidjourney ? `每组 ${currentUnitCost.toFixed(1)} 点，每组通常返回 4 张原图。` : `单张 ${currentUnitCost.toFixed(1)} 点${selectedRoute.line === 'directapi' && nanoBananaLayers && canUseNanoBananaLayers ? '（含分层 +3 点）' : ''}，最终按数量自动合计。`}
        </div>
      </div>
    </>
  );
};

export default ImageFormConfig;
