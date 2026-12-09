import { describe, it, expect } from 'vitest';
import {
  PORT_443_WAIT_INTERVAL_MS,
  PORT_443_WAIT_TIMEOUT_MS,
  probeLoopback443,
  waitForLoopback443,
} from '../port443.js';

/**
 * Injected net.connect stand-in (no real sockets).
 * @param {'connect'|'error'|'timeout'} outcome
 */
function fakeConnect(outcome) {
  return (_opts, onConnect) => {
    /** @type {Record<string, Array<(err?: Error) => void>>} */
    const handlers = { error: [] };
    /** @type {(() => void)|undefined} */
    let timeoutFn;
    const socket = {
      once(event, fn) {
        (handlers[event] ||= []).push(fn);
        return socket;
      },
      on() {
        return socket;
      },
      removeAllListeners() {
        handlers.error = [];
        return socket;
      },
      destroy() {
        socket.destroyed = true;
      },
      setTimeout(_ms, fn) {
        timeoutFn = fn;
        return socket;
      },
    };
    queueMicrotask(() => {
      if (outcome === 'connect') onConnect?.();
      else if (outcome === 'error') {
        for (const fn of handlers.error || []) fn(new Error('ECONNREFUSED'));
      } else if (outcome === 'timeout') timeoutFn?.();
    });
    return socket;
  };
}

describe('port443 constants', () => {
  it('polls every 250 ms for at most 10 s', () => {
    expect(PORT_443_WAIT_INTERVAL_MS).toBe(250);
    expect(PORT_443_WAIT_TIMEOUT_MS).toBe(10_000);
  });
});

describe('probeLoopback443', () => {
  it('returns true when the injected connect succeeds', async () => {
    await expect(
      probeLoopback443({ connect: fakeConnect('connect') })
    ).resolves.toBe(true);
  });

  it('returns false when the injected connect errors', async () => {
    await expect(
      probeLoopback443({ connect: fakeConnect('error') })
    ).resolves.toBe(false);
  });

  it('returns false when the injected connect times out', async () => {
    await expect(
      probeLoopback443({ connect: fakeConnect('timeout') })
    ).resolves.toBe(false);
  });
});

describe('waitForLoopback443', () => {
  it('succeeds after N failed polls', async () => {
    let polls = 0;
    const result = await waitForLoopback443({
      probePort443: async () => {
        polls += 1;
        return polls >= 3;
      },
      sleep: async () => {},
      port443WaitIntervalMs: PORT_443_WAIT_INTERVAL_MS,
      port443WaitTimeoutMs: PORT_443_WAIT_TIMEOUT_MS,
    });
    expect(result).toEqual({ ok: true, polls: 3 });
  });

  it('times out when the probe never succeeds', async () => {
    let t = 0;
    const result = await waitForLoopback443({
      probePort443: async () => false,
      sleep: async (ms) => {
        t += ms;
      },
      now: () => t,
      port443WaitIntervalMs: 250,
      port443WaitTimeoutMs: 500,
    });
    expect(result.ok).toBe(false);
    expect(result.polls).toBeGreaterThanOrEqual(1);
  });
});
