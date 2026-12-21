import imageRouteCatalog from '../../config/imageRoutes.json';
import { getImageModelById, getImageModelRequestName } from './imageModels';
import { roundNonNegativePoint } from '../utils/pointFormat';

export type ImageRouteTransport = 'openai-image' | 'gemini-native' | 'higgsfield-image' | 'midjourney-proxy' | 'metaso-image';
export type ImageRouteMode = 'async' | 'sync';
export type ImageRouteSizeKey = '1k' | '2k' | '4k' | '8k' | '720p' | '1080p';
export type ImageRouteQuality = 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | '0.25' | '0.5' | '1' | '2';

export const MOUXIHUB_MIDJOURNEY_ROUTE_ID = 'midjourney-v8.2-mouxihub-fast';

export const DEFAULT_IMAGE_ROUTE_QUALITIES: ImageRouteQuality[] = [
  'auto',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
];

export interface ImageRouteSizeOverrideConfig {
  upstreamModel?: string;
  pointCost?: number;
  inputImagePointCost?: number;
  apiKeyEnv?: string;
}

export type ImageRouteSizeOverrideMap = Partial<
  Record<ImageRouteSizeKey, ImageRouteSizeOverrideConfig>
>;

export interface ImageRouteConfig {
  id: string;
  label: string;
  description?: string;
  modelFamily: string;
  line: string;
  transport: ImageRouteTransport;
  mode: ImageRouteMode;
  baseUrl: string;
  generatePath: string;
  taskPath?: string;
  editPath?: string;
  chatPath?: string;
  upstreamModel?: string;
  useRequestModel?: boolean;
  allowUserApiKeyWithoutLogin?: boolean;
  apiKeyEnv?: string;
  mj9Prices?: Record<string, number>;
  pointCost?: number;
  sizeOverrides?: ImageRouteSizeOverrideMap;
  supportedQualities?: ImageRouteQuality[];
  // 'url': the upstream returns image links, so fast mode can download directly.
  resultKind?: 'url' | 'inline';
  isActive?: boolean;
  isDefaultRoute?: boolean;
  isDefaultNanoBananaLine?: boolean;
  sortOrder?: number;
  hasApiKey?: boolean;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface ImageRouteCatalogShape {
  defaultRouteId: string;
  defaultNanoBananaLine: string;
  routes: ImageRouteConfig[];
}

export interface ImageRouteOption {
  value: string;
  label: string;
  description?: string;
  badge?: string;
  isDirectUserApiKeyCompatible?: boolean;
}

const API_BASE_URL = '/api';

const cleanUrl = (url: string) => url.replace(/\/$/, '');

const isImageRouteQuality = (value: unknown): value is ImageRouteQuality =>
  [...DEFAULT_IMAGE_ROUTE_QUALITIES, '0.25', '0.5', '1', '2'].includes(value as ImageRouteQuality);

const normalizeSupportedQualities = (value: unknown): ImageRouteQuality[] => {
  if (!Array.isArray(value)) return [...DEFAULT_IMAGE_ROUTE_QUALITIES];
  const normalized = value
    .map((item) => String(item || '').trim().toLowerCase())
    .filter(isImageRouteQuality);
  return normalized.length > 0
    ? Array.from(new Set(normalized))
    : [...DEFAULT_IMAGE_ROUTE_QUALITIES];
};

const normalizeSizeKey = (value?: string): ImageRouteSizeKey | '' => {
  const normalized = String(value || '').trim().toLowerCase();
  return ['1k', '2k', '4k', '8k', '720p', '1080p'].includes(normalized) ? (normalized as ImageRouteSizeKey) : '';
};

const normalizeSizeOverrides = (
  overrides?: ImageRouteSizeOverrideMap | null,
): ImageRouteSizeOverrideMap => {
  const next: ImageRouteSizeOverrideMap = {};
  if (!overrides || typeof overrides !== 'object') {
    return next;
  }

  Object.entries(overrides).forEach(([rawKey, rawValue]) => {
    const key = normalizeSizeKey(rawKey);
    if (!key || !rawValue || typeof rawValue !== 'object') {
      return;
    }

    const upstreamModel = String(rawValue.upstreamModel || '').trim();
    const parsedPointCost = Number.parseFloat(String(rawValue.pointCost ?? ''));
    const parsedInputImagePointCost = Number.parseFloat(String(rawValue.inputImagePointCost ?? ''));
    const apiKeyEnv = String(rawValue.apiKeyEnv || '').trim();
    const entry: ImageRouteSizeOverrideConfig = {};
    if (upstreamModel) {
      entry.upstreamModel = upstreamModel;
    }
    if (Number.isFinite(parsedPointCost) && parsedPointCost >= 0) {
      entry.pointCost = roundNonNegativePoint(parsedPointCost, 0);
    }
    if (Number.isFinite(parsedInputImagePointCost) && parsedInputImagePointCost >= 0) {
      entry.inputImagePointCost = parsedInputImagePointCost;
    }
    if (apiKeyEnv) {
      entry.apiKeyEnv = apiKeyEnv;
    }
    if (entry.upstreamModel || Number.isFinite(entry.pointCost) || Number.isFinite(entry.inputImagePointCost) || entry.apiKeyEnv) {
      next[key] = entry;
    }
  });

  return next;
};

const normalizeRoute = (route: Partial<ImageRouteConfig> = {}): ImageRouteConfig => ({
  id: String(route.id || '').trim(),
  label: String(route.label || route.id || 'Route').trim(),
  description: String(route.description || '').trim(),
  modelFamily: String(route.modelFamily || 'default').trim(),
  line: String(route.line || 'default').trim(),
  transport: (route.transport || 'openai-image') as ImageRouteTransport,
  mode: (route.mode || 'async') as ImageRouteMode,
  baseUrl: String(route.baseUrl || '').trim(),
  generatePath: String(route.generatePath || '/v1/images/generations').trim(),
  taskPath: String(route.taskPath || '').trim(),
  editPath: String(route.editPath || '').trim(),
  chatPath: String(route.chatPath || '').trim(),
  upstreamModel: String(route.upstreamModel || '').trim(),
  useRequestModel: route.useRequestModel === true,
  allowUserApiKeyWithoutLogin: route.allowUserApiKeyWithoutLogin === true,
  apiKeyEnv: String(route.apiKeyEnv || '').trim(),
  ...(route.mj9Prices ? { mj9Prices: route.mj9Prices } : {}),
  pointCost: roundNonNegativePoint(route.pointCost || 0, 0),
  sizeOverrides: normalizeSizeOverrides(route.sizeOverrides),
  supportedQualities: normalizeSupportedQualities(route.supportedQualities),
  resultKind: route.resultKind === 'url' ? 'url' : 'inline',
  isActive: route.isActive !== false,
  isDefaultRoute: route.isDefaultRoute === true,
  isDefaultNanoBananaLine: route.isDefaultNanoBananaLine === true,
  sortOrder: Number(route.sortOrder || 0),
  hasApiKey: route.hasApiKey === true,
  createdAt: route.createdAt || null,
  updatedAt: route.updatedAt || null,
});

const normalizeCatalog = (
  input: Partial<ImageRouteCatalogShape> | null | undefined,
): ImageRouteCatalogShape => {
  const normalizedRoutes = Array.isArray(input?.routes)
    ? input!.routes
        .map((route) => normalizeRoute(route))
        .filter((route) => route.id)
        .sort((left, right) => {
          if ((left.sortOrder || 0) !== (right.sortOrder || 0)) {
            return (left.sortOrder || 0) - (right.sortOrder || 0);
          }
          return left.label.localeCompare(right.label);
        })
    : [];
  const routes = normalizedRoutes;

  const defaultRouteId =
    String(input?.defaultRouteId || '').trim() ||
    routes.find((route) => route.isDefaultRoute)?.id ||
    routes[0]?.id ||
    'openai-image-default';
  const defaultNanoBananaLine =
    String(input?.defaultNanoBananaLine || '').trim() ||
    routes.find((route) => route.modelFamily === 'nano-banana' && route.isDefaultNanoBananaLine)
      ?.line ||
    routes.find((route) => route.modelFamily === 'nano-banana')?.line ||
    'line1';

  return {
    defaultRouteId,
    defaultNanoBananaLine,
    routes,
  };
};

let catalogState = normalizeCatalog(imageRouteCatalog as ImageRouteCatalogShape);
let pendingLoad: Promise<ImageRouteCatalogShape> | null = null;
const listeners = new Set<() => void>();

const emitCatalogChange = () => {
  listeners.forEach((listener) => listener());
};

const setCatalogState = (nextCatalog: Partial<ImageRouteCatalogShape>) => {
  catalogState = normalizeCatalog(nextCatalog);
  emitCatalogChange();
  return catalogState;
};

export const getImageRouteCatalogSnapshot = (): ImageRouteCatalogShape => catalogState;

export const subscribeImageRouteCatalog = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const refreshImageRouteCatalog = async (): Promise<ImageRouteCatalogShape> => {
  if (typeof window === 'undefined') {
    return catalogState;
  }

  const response = await fetch(`${cleanUrl(API_BASE_URL)}/image-routes/catalog`, {
    method: 'GET',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
    },
  });

  const data = (await response.json().catch(() => ({}))) as ImageRouteCatalogShape & {
    error?: string;
  };

  if (!response.ok) {
    throw new Error(data.error || 'Failed to load image route catalog');
  }

  return setCatalogState(data);
};

export const ensureImageRouteCatalogLoaded = async (): Promise<ImageRouteCatalogShape> => {
  if (typeof window === 'undefined') {
    return catalogState;
  }

  if (!pendingLoad) {
    pendingLoad = refreshImageRouteCatalog().finally(() => {
      pendingLoad = null;
    });
  }

  return pendingLoad;
};

export const IMAGE_ROUTES = (): ImageRouteConfig[] => catalogState.routes;
export const DEFAULT_IMAGE_ROUTE_ID = () => catalogState.defaultRouteId;
export const DEFAULT_NANO_BANANA_LINE = () => catalogState.defaultNanoBananaLine;

export const getImageRouteById = (routeId?: string): ImageRouteConfig => {
  return (
    IMAGE_ROUTES().find((route) => route.id === routeId) ||
    IMAGE_ROUTES().find((route) => route.id === DEFAULT_IMAGE_ROUTE_ID()) ||
    IMAGE_ROUTES()[0]
  );
};

export const getImageRoutesByModelFamily = (modelFamily: string): ImageRouteConfig[] =>
  IMAGE_ROUTES().filter((route) => route.modelFamily === modelFamily);

const buildUserFacingRouteLabel = (line: string, fallbackLabel?: string) => {
  const normalizedLine = String(line || '').trim().toLowerCase();
  const lineMatch = normalizedLine.match(/^line\s*([0-9]+)$/i);
  if (lineMatch?.[1]) {
    return `线路 ${lineMatch[1]}`;
  }

  if (normalizedLine === 'default') {
    return '默认';
  }

  const sanitizedFallback = String(fallbackLabel || '').trim();
  return sanitizedFallback || '线路';
};

export const getNanoBananaRouteByLine = (line?: string): ImageRouteConfig => {
  return (
    getImageRoutesByModelFamily('nano-banana').find((route) => route.line === line) ||
    getImageRoutesByModelFamily('nano-banana').find(
      (route) => route.line === DEFAULT_NANO_BANANA_LINE(),
    ) ||
    getImageRouteById(DEFAULT_IMAGE_ROUTE_ID())
  );
};

export const getSelectedImageRoute = (
  imageModel: string,
  imageLine?: string,
): ImageRouteConfig => {
  const modelConfig = getImageModelById(imageModel);
  const routeFamily = String(modelConfig?.routeFamily || 'default').trim() || 'default';
  const familyRoutes = getImageRoutesByModelFamily(routeFamily);

  if (familyRoutes.length === 0) {
    return getImageRouteById(DEFAULT_IMAGE_ROUTE_ID());
  }

  if (routeFamily === 'nano-banana') {
    return (
      familyRoutes.find((route) => route.line === imageLine) ||
      familyRoutes.find((route) => route.line === DEFAULT_NANO_BANANA_LINE()) ||
      familyRoutes[0]
    );
  }

  return (
    familyRoutes.find((route) => route.line === imageLine) ||
    familyRoutes.find((route) => route.isDefaultRoute) ||
    familyRoutes[0]
  );
};

export const getLowestCostImageRouteForModel = (
  imageModel: string,
  imageSize?: string,
  {
    directKeyOnly = false,
  }: {
    directKeyOnly?: boolean;
  } = {},
): ImageRouteConfig | null => {
  const modelConfig = getImageModelById(imageModel);
  const routeFamily = String(modelConfig?.routeFamily || 'default').trim() || 'default';
  const familyRoutes = getImageRoutesByModelFamily(routeFamily).filter((route) => {
    if (route.isActive === false) return false;
    return directKeyOnly ? route.allowUserApiKeyWithoutLogin === true : true;
  });

  if (familyRoutes.length === 0) return null;

  return [...familyRoutes].sort((left, right) => {
    const leftCost = getImageRoutePointCost(left, imageSize);
    const rightCost = getImageRoutePointCost(right, imageSize);
    if (leftCost !== rightCost) return leftCost - rightCost;

    const leftDefault = left.isDefaultRoute || left.isDefaultNanoBananaLine ? 1 : 0;
    const rightDefault = right.isDefaultRoute || right.isDefaultNanoBananaLine ? 1 : 0;
    if (leftDefault !== rightDefault) return rightDefault - leftDefault;

    if ((left.sortOrder || 0) !== (right.sortOrder || 0)) {
      return (left.sortOrder || 0) - (right.sortOrder || 0);
    }

    return left.label.localeCompare(right.label);
  })[0];
};

export const getImageRouteOptions = (
  imageModel: string,
  {
    preferCompatibleFirst = false,
    recommendCompatible = false,
    directKeyOnly = false,
  }: {
    preferCompatibleFirst?: boolean;
    recommendCompatible?: boolean;
    directKeyOnly?: boolean;
  } = {},
): ImageRouteOption[] => {
  const modelConfig = getImageModelById(imageModel);
  const routeFamily = String(modelConfig?.routeFamily || '').trim();
  if (!routeFamily) {
    return [];
  }

  const familyRoutes = getImageRoutesByModelFamily(routeFamily).filter((route) => {
    if (route.isActive === false) return false;
    return directKeyOnly ? route.allowUserApiKeyWithoutLogin === true : true;
  });
  if (familyRoutes.length <= 1) {
    return [];
  }

  const sortedRoutes = preferCompatibleFirst
    ? [...familyRoutes].sort((left, right) => {
        const leftCompatible = left.allowUserApiKeyWithoutLogin === true ? 1 : 0;
        const rightCompatible = right.allowUserApiKeyWithoutLogin === true ? 1 : 0;
        if (leftCompatible !== rightCompatible) return rightCompatible - leftCompatible;
        if ((left.sortOrder || 0) !== (right.sortOrder || 0)) {
          return (left.sortOrder || 0) - (right.sortOrder || 0);
        }
        return left.label.localeCompare(right.label);
      })
    : familyRoutes;

  return sortedRoutes.map((route) => ({
    value: route.line,
    label: buildUserFacingRouteLabel(route.line, route.label),
    description: undefined,
    badge: undefined,
    isDirectUserApiKeyCompatible: route.allowUserApiKeyWithoutLogin === true,
  }));
};

export const canUseDirectUserApiKeyForImageModel = (imageModel: string): boolean => {
  const modelConfig = getImageModelById(imageModel);
  const routeFamily = String(modelConfig?.routeFamily || '').trim();
  if (!routeFamily) return false;

  return getImageRoutesByModelFamily(routeFamily).some(
    (route) => route.isActive !== false && route.allowUserApiKeyWithoutLogin === true,
  );
};

export const isGeminiNativeImageRoute = (route: ImageRouteConfig) =>
  route.transport === 'gemini-native';

export const allowsDirectUserApiKeyImageRoute = (route?: ImageRouteConfig | null): boolean => {
  if (!route) return false;
  return route.allowUserApiKeyWithoutLogin === true;
};

export const getImageRouteSizeOverride = (
  route?: ImageRouteConfig | null,
  imageSize?: string,
): ImageRouteSizeOverrideConfig | null => {
  const key = normalizeSizeKey(imageSize);
  if (!route || !key) return null;
  return route.sizeOverrides?.[key] || null;
};

export const getImageRoutePointCost = (
  route?: ImageRouteConfig | null,
  imageSize?: string,
  options: { layers?: boolean } = {},
): number => {
  const sizeOverride = getImageRouteSizeOverride(route, imageSize);
  const baseCost = (sizeOverride && Number.isFinite(sizeOverride.pointCost)
    ? sizeOverride.pointCost
    : route?.pointCost) ?? 0;
  const layerSurcharge = route?.modelFamily === 'nano-banana-3' && route.line === 'directapi' && options.layers ? 3 : 0;
  return roundNonNegativePoint(baseCost + layerSurcharge, 0);
};

export const getImageRouteEstimatedPointCost = (
  route: ImageRouteConfig | null | undefined,
  imageSize: string | undefined,
  quantity = 1,
  inputImageCount = 0,
): number => {
  const sizeOverride = getImageRouteSizeOverride(route, imageSize);
  const outputPointCost = sizeOverride && Number.isFinite(sizeOverride.pointCost)
    ? roundNonNegativePoint(sizeOverride.pointCost, 0)
    : roundNonNegativePoint(route?.pointCost || 0, 0);
  const rawInputPointCost = Number(sizeOverride?.inputImagePointCost ?? 0);
  const inputPointCost = Number.isFinite(rawInputPointCost) && rawInputPointCost >= 0
    ? rawInputPointCost
    : 0;
  const outputCount = Math.max(1, Number(quantity || 1));
  const referenceCount = Math.max(0, Number(inputImageCount || 0));
  return roundNonNegativePoint(
    (outputPointCost + inputPointCost * referenceCount) * outputCount,
    0,
  );
};

export const getImageRouteSupportedQualities = (
  route?: ImageRouteConfig | null,
): ImageRouteQuality[] => normalizeSupportedQualities(route?.supportedQualities);

export const getDefaultImageRouteQuality = (
  route?: ImageRouteConfig | null,
): ImageRouteQuality => getImageRouteSupportedQualities(route)[0] || 'auto';

export const getImageRouteSizeOptions = (
  route?: ImageRouteConfig | null,
  modelSizeOptions: string[] = [],
): string[] => {
  const options = modelSizeOptions.length > 0 ? modelSizeOptions : ['1k'];
  if (route?.transport === 'metaso-image') return options;
  const routeSizeKeys = Object.keys(route?.sizeOverrides || {}).filter((value) =>
    normalizeSizeKey(value),
  );
  if (!route || routeSizeKeys.length === 0) return options;

  const allowed = new Set([...routeSizeKeys, 'auto']);
  const filtered = options.filter((value) => allowed.has(String(value || '').trim().toLowerCase()));
  return filtered.length > 0 ? filtered : options;
};

export const getImageModelNameForRoute = ({
  imageModel,
  imageLine,
  imageSize,
}: {
  imageModel: string;
  imageLine?: string;
  imageSize?: string;
}): string => {
  const route = getSelectedImageRoute(imageModel, imageLine);
  const requestModel = getImageModelRequestName(imageModel);
  const sizeOverride = getImageRouteSizeOverride(route, imageSize);

  if (sizeOverride?.upstreamModel) {
    return sizeOverride.upstreamModel;
  }

  if (route.upstreamModel) {
    return route.upstreamModel;
  }

  if (route.useRequestModel) {
    return requestModel;
  }

  return requestModel;
};
