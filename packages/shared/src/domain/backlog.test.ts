import { describe, expect, it } from 'vitest';
import { backlogKey } from './backlog.ts';

describe('backlogKey', () => {
  it('names one primitive however its requester wrote it', () => {
    const forms = ['Ring buffer', 'ring_buffers', 'ring-buffer', '  RING  BUFFER ', 'ring buffer.'];
    expect(new Set(forms.map(backlogKey))).toEqual(new Set(['ring_buffer']));
    expect(backlogKey('three_d_crowd_scene')).toBe('three_d_crowd_scene');
    expect(backlogKey('cell_density_heatmap')).not.toBe(backlogKey('cell_density_heatmaps_x'));
  });

  it('keeps a name with nothing to fold', () => {
    expect(backlogKey('***')).toBe('***');
  });
});
