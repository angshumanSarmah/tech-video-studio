import { describe, expect, it } from 'vitest';
import { braceLayout, bracePoints } from './brace.ts';

describe('bracePoints', () => {
  const points = bracePoints(400, 40);

  it('starts and ends at the top corners and reaches its tip at the middle', () => {
    expect(points[0]?.x).toBeCloseTo(0);
    expect(points[0]?.y).toBeCloseTo(0);
    expect(points.at(-1)?.x).toBeCloseTo(400);
    expect(points.at(-1)?.y).toBeCloseTo(0);
    const tip = points.reduce((a, b) => (b.y > a.y ? b : a));
    expect(tip.x).toBeCloseTo(200);
    expect(tip.y).toBeCloseTo(40);
  });

  it('is symmetric and runs left to right', () => {
    for (let i = 1; i < points.length; i += 1) {
      expect(points[i]?.x ?? 0).toBeGreaterThanOrEqual((points[i - 1]?.x ?? 0) - 1e-9);
    }
    const n = points.length;
    expect(points[2]?.y).toBeCloseTo(points[n - 3]?.y ?? NaN);
  });

  it('keeps short braces inside their box', () => {
    for (const p of bracePoints(60, 40)) {
      expect(p.x).toBeGreaterThanOrEqual(-1e-9);
      expect(p.x).toBeLessThanOrEqual(60 + 1e-9);
      expect(p.y).toBeLessThanOrEqual(40 + 1e-9);
    }
  });
});

describe('braceLayout', () => {
  const m = { inset: 3, depth: 40, labelGap: 8, labelWidth: 100, labelHeight: 20 };
  const box = { width: 400, height: 74 };
  const ys = (points: { y: number }[]) => points.map((p) => p.y);

  it('without a span, spans the box under its targets, as before', () => {
    const { points, label } = braceLayout(box, undefined, m);
    expect(points).toEqual(bracePoints(394, 40).map((p) => ({ x: p.x + 3, y: p.y + 3 })));
    expect(label).toEqual({ left: 0, top: 51, width: 400 });
  });

  it('with targets above, runs from `from` to `to` with its ends at the top', () => {
    const { points, label } = braceLayout(box, { from: 50, to: 150, targets: 'above' }, m);
    expect(points[0]?.x).toBeCloseTo(50);
    expect(points[0]?.y).toBeCloseTo(3);
    expect(points.at(-1)?.x).toBeCloseTo(150);
    expect(Math.max(...ys(points))).toBeCloseTo(43);
    expect(label).toEqual({ left: 50, top: 51, width: 100 });
  });

  it('with targets below, ends at the bottom and points up at its label', () => {
    const { points, label } = braceLayout(box, { from: 200, to: 390, targets: 'below' }, m);
    expect(points[0]?.x).toBeCloseTo(200);
    expect(points[0]?.y).toBeCloseTo(71);
    expect(Math.min(...ys(points))).toBeCloseTo(31);
    expect(label.top).toBe(3);
    expect(label.left + label.width / 2).toBeCloseTo(295);
  });

  it('keeps the label inside the box when the brace is near an edge', () => {
    const { label } = braceLayout(box, { from: 3, to: 40, targets: 'above' }, m);
    expect(label.left).toBe(0);
    const right = braceLayout(box, { from: 360, to: 397, targets: 'above' }, m).label;
    expect(right.left + right.width).toBe(400);
  });
});
