import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { NodeData } from '../../types';
import { sanitizePersistedNode } from './canvasStore';

const node: NodeData = { id: 'image', type: 'IMAGE', x: 0, y: 0, width: 512, height: 512, loading: true, taskId: 'task', generationStartedAt: 1_790_000_000_000 };

describe('persisted generation feedback', () => {
  it('persists a valid source aspect ratio for stable canvas image fitting', () => {
    const withRatio = sanitizePersistedNode({ ...node, imageAspectRatio: 16 / 9 } as NodeData);
    const withInvalidRatio = sanitizePersistedNode({ ...node, imageAspectRatio: Number.POSITIVE_INFINITY } as NodeData);

    expect((withRatio as NodeData & { imageAspectRatio?: number }).imageAspectRatio).toBe(16 / 9);
    expect((withInvalidRatio as NodeData & { imageAspectRatio?: number }).imageAspectRatio).toBeUndefined();
  });

  it('persists batch identifiers used to reconnect canvas results to their tasks', () => {
    const saved = sanitizePersistedNode({
      ...node,
      batchId: 'batch-a',
      batchTaskId: 'task-a',
    } as NodeData);

    expect(saved).toMatchObject({ batchId: 'batch-a', batchTaskId: 'task-a' });
  });

  it('restores reported progress, queue status and the original start time', () => {
    const saved = sanitizePersistedNode({ ...node, progress: 65, progressSource: 'reported', generationStatus: 'QUEUED' });
    expect(saved).toMatchObject({ progress: 65, progressSource: 'reported', generationStatus: 'QUEUED', generationStartedAt: node.generationStartedAt });
  });

  it('does not persist legacy simulated values as reported progress', () => {
    const saved = sanitizePersistedNode({ ...node, progress: 65, progressSource: 'estimated' });
    expect(saved.progress).toBeUndefined();
    expect(saved.progressSource).toBeUndefined();
  });

  it('migrates an old waiting task to a stable start timestamp for refresh recovery', () => {
    const saved = sanitizePersistedNode({ ...node, generationStartedAt: undefined });
    expect(saved.generationStartedAt).toBeGreaterThan(0);
    expect(sanitizePersistedNode(saved).generationStartedAt).toBe(saved.generationStartedAt);
  });
});
