import type { RepeatMode } from '../types';

export function cycleRepeatMode(current: RepeatMode): RepeatMode {
  if (current === 'off') return 'all';
  if (current === 'all') return 'one';
  return 'off';
}

export function pickNextTrackIndex(params: {
  currentIndex: number;
  queueLength: number;
  shuffle: boolean;
  repeat: RepeatMode;
  autoAdvance: boolean;
  randomFn?: () => number;
}): number | null {
  const { currentIndex, queueLength, shuffle, repeat, autoAdvance, randomFn = Math.random } = params;
  if (queueLength <= 0) return null;
  if (autoAdvance && repeat === 'one') return currentIndex;
  if (queueLength === 1) {
    return repeat === 'all' || !autoAdvance ? 0 : null;
  }

  if (shuffle) {
    let next = Math.floor(randomFn() * queueLength);
    if (next === currentIndex) {
      next = (currentIndex + 1) % queueLength;
    }
    return next;
  }

  const next = currentIndex + 1;
  if (next < queueLength) return next;
  return repeat === 'all' ? 0 : null;
}

export function pickPreviousTrackIndex(params: {
  currentIndex: number;
  queueLength: number;
  currentTimeSec: number;
  repeat: RepeatMode;
}): { action: 'restart' } | { action: 'goto'; index: number } | { action: 'none' } {
  const { currentIndex, queueLength, currentTimeSec, repeat } = params;
  if (queueLength <= 0) return { action: 'none' };
  if (currentTimeSec > 3) return { action: 'restart' };
  if (currentIndex > 0) return { action: 'goto', index: currentIndex - 1 };
  if (repeat === 'all' && queueLength > 1) return { action: 'goto', index: queueLength - 1 };
  return { action: 'restart' };
}
