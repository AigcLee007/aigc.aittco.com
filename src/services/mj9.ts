import { useCanvasStore } from '../store/canvasStore';
import { getImageJobOwner } from './imageJobClient';
import { getStoredAuthSessionToken, buildBillingIdentityHeaders } from './accountIdentity';
import { findCanvasFreePositions } from '../utils/canvasPlacement';

type DialogOptions = {
  taskId?: string;
  index: number;
  uiMode: 'canvas';
  onTask: (id: string, prompt: string) => Promise<void>;
};

export function openMj9(taskId?: string, index = 1) {
  const dialog = (window as Window & { MJ9?: { open(options: DialogOptions): void } }).MJ9;
  const token = getStoredAuthSessionToken();
  dialog?.open({ taskId, index, uiMode: 'canvas', async onTask(id, prompt) {
    if (!token) return;
    const owner = await getImageJobOwner(buildBillingIdentityHeaders(token));
    const state = useCanvasStore.getState();
    if (!owner || token !== getStoredAuthSessionToken() || state.nodes.some(n => n.taskId === id)) return;
    const anchor = state.nodes.find(n => n.taskId === taskId) || state.nodes.at(-1);
    const width = anchor?.width || 512;
    const height = anchor?.height || 512;
    const [position] = anchor ? findCanvasFreePositions(state.nodes, [{width,height}], anchor) : [{x:360, y:100}];
    state.addNode({ id: 'mj9-' + id, type: 'IMAGE', ...position, width, height, src: '', opacity: 1,
      loading: true, locked: false, taskId: id, prompt, generationOwnerId: owner, generationStartedAt: Date.now(),
      generationInfo: { source: 'generated', modelId: 'midjourney-v9', modelName: 'Midjourney V9' },
      history: [], historyIndex: 0 }, true);
  }});
}
