import net from 'node:net';

/** Poll interval while waiting for Caddy to accept TCP 443. */
export const PORT_443_WAIT_INTERVAL_MS = 250;

/** Give up waiting for TCP 443 after this many milliseconds. */
export const PORT_443_WAIT_TIMEOUT_MS = 10_000;

export const PORT_443_HOST = '127.0.0.1';
export const PORT_443_PORT = 443;

/**
 * True when TCP 127.0.0.1:443 accepts a connection.
 * Inject `connect` in tests; never required to hit a real socket.
 *
 * @param {object} [opts]
 * @param {(options: net.NetConnectOpts, connectionListener?: () => void) => net.Socket} [opts.connect]
 * @param {string} [opts.host]
 * @param {number} [opts.port]
 * @param {number} [opts.connectTimeoutMs]
 * @returns {Promise<boolean>}
 */
export function probeLoopback443(opts = {}) {
  const host = opts.host || PORT_443_HOST;
  const port = opts.port ?? PORT_443_PORT;
  const timeoutMs = opts.connectTimeoutMs ?? PORT_443_WAIT_INTERVAL_MS;
  const connect = opts.connect || ((options, onConnect) => net.connect(options, onConnect));

  return new Promise((resolve) => {
    let settled = false;
    /** @type {net.Socket|undefined} */
    let socket;

    const finish = (ok) => {
      if (settled) return;
      settled = true;
      if (socket) {
        socket.removeAllListeners();
        socket.on('error', () => {});
        socket.destroy();
      }
      resolve(ok);
    };

    try {
      socket = connect({ host, port }, () => finish(true));
    } catch {
      finish(false);
      return;
    }

    socket.once('error', () => finish(false));
    if (typeof socket.setTimeout === 'function') {
      socket.setTimeout(timeoutMs, () => finish(false));
    }
  });
}

/**
 * Poll until TCP 443 accepts connections, or until the timeout.
 * Interval and timeout are constants, overridable for tests.
 *
 * @param {object} [opts]
 * @param {() => Promise<boolean>|boolean} [opts.probePort443]
 * @param {(ms: number) => Promise<void>} [opts.sleep]
 * @param {() => number} [opts.now]
 * @param {number} [opts.port443WaitIntervalMs]
 * @param {number} [opts.port443WaitTimeoutMs]
 * @returns {Promise<{ ok: boolean, polls: number }>}
 */
export async function waitForLoopback443(opts = {}) {
  const probe =
    opts.probePort443 || (() => probeLoopback443(opts));
  const sleep =
    opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = opts.now || Date.now;
  const intervalMs =
    opts.port443WaitIntervalMs ?? PORT_443_WAIT_INTERVAL_MS;
  const timeoutMs =
    opts.port443WaitTimeoutMs ?? PORT_443_WAIT_TIMEOUT_MS;
  const interval = Math.max(0, Number(intervalMs) || 0);
  const timeout = Math.max(0, Number(timeoutMs) || 0);
  const started = now();
  const step = Math.max(interval, 1);
  const maxPolls = timeout === 0 ? 1 : Math.floor(timeout / step) + 1;
  let polls = 0;

  while (polls < maxPolls && now() - started <= timeout) {
    polls += 1;
    if (await probe()) return { ok: true, polls };
    if (polls >= maxPolls || now() - started >= timeout) break;
    await sleep(interval);
  }

  return { ok: false, polls };
}
