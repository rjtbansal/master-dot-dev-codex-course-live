// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { watchDeadline } from './auctionDeadline';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('ticks at the deadline between regular countdown updates and stops on cleanup', () => {
  vi.useFakeTimers();
  const tick = vi.fn();
  const stop = watchDeadline(1250, tick, vi.fn());
  vi.advanceTimersByTime(1249);
  expect(tick).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1);
  expect(tick).toHaveBeenCalledTimes(2);
  stop();
  vi.advanceTimersByTime(5000);
  expect(tick).toHaveBeenCalledTimes(2);
});

it('rechecks time and refreshes when a background tab becomes visible', () => {
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  const tick = vi.fn();
  const refresh = vi.fn();
  const stop = watchDeadline(30000, tick, refresh);
  document.dispatchEvent(new Event('visibilitychange'));
  expect(tick).not.toHaveBeenCalled();
  visibility.mockReturnValue('visible');
  document.dispatchEvent(new Event('visibilitychange'));
  expect(tick).toHaveBeenCalledTimes(1);
  expect(refresh).toHaveBeenCalledTimes(1);
  stop();
  document.dispatchEvent(new Event('visibilitychange'));
  expect(refresh).toHaveBeenCalledTimes(1);
});
