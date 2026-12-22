import { afterEach, expect, it, vi } from 'vitest';
import { useView } from '../src/store/view';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const target = { x: 10, y: 4000, zoom: 1 };

it('never overshoots when frame times lag behind, and always arrives', () => {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
  vi.stubGlobal('cancelAnimationFrame', () => { frames.length = 0; });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  useView.getState().set({ x: 0, y: 0, zoom: 1 });
  useView.getState().animateTo(target);
  frames.shift()!(-5000);
  expect(useView.getState().y).toBe(0);
  frames.shift()!(-4900);
  expect(useView.getState().y).toBeGreaterThan(0);
  expect(useView.getState().y).toBeLessThan(4000);
  vi.advanceTimersByTime(1000);
  expect(useView.getState()).toMatchObject(target);
});
