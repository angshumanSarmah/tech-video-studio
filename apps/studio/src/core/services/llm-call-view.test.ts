import { describe, expect, it } from 'vitest';
import { callJobIds } from './llm-call-view.ts';

describe('callJobIds', () => {
  const at = (sec: number) => new Date(sec * 1000);
  const starts = [
    { jobId: 1, at: at(10) },
    { jobId: 2, at: at(20) },
  ];

  it('places a call in the job that last started before it', () => {
    const calls = [
      { id: 1, createdAt: at(5) },
      { id: 2, createdAt: at(15), model: 'deepseek-chat' },
      { id: 3, createdAt: at(25) },
    ];
    expect([...callJobIds(starts, calls)]).toEqual([
      [1, null],
      [2, 1],
      [3, 2],
    ]);
  });

  it('places an imported external answer in no job', () => {
    const calls = [{ id: 4, createdAt: at(25), model: 'external:chatgpt' }];
    expect(callJobIds(starts, calls).get(4)).toBeNull();
  });
});
