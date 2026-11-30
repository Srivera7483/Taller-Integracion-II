const { createClient } = require('redis');
const { createAdapter } = require('@socket.io/redis-adapter');

const sanitizeRedisUrlForLog = (rawUrl) => {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.password) parsed.password = '***';
    return parsed.toString();
  } catch {
    return String(rawUrl).replace(/:\/\/[^@]+@/, '://***@');
  }
};

const safeDisconnect = async (client) => {
  if (!client) return;
  try {
    if (client.isOpen) {
      await client.disconnect();
    }
  } catch {
    // Ignorar errores al limpiar clientes no conectados
  }
};

/**
 * Configura el adaptador de Redis para Socket.IO con arranque no bloqueante (fail-open),
 * timeout acotado, fallback real al adaptador local en memoria y reconexión controlada.
 */
async function attachRedisAdapter(io, options = {}) {
  const logger = options.logger || console;
  const redisEnabled = (options.enabled ?? process.env.REDIS_ENABLED ?? 'true') !== 'false';

  if (!redisEnabled) {
    logger.info('[Socket.io - Redis] Adaptador deshabilitado por configuración; operando en modo local.');
    return {
      mode: 'local',
      isRedisConnected: false,
      pubClient: null,
      subClient: null,
      close: async () => {},
    };
  }

  const redisUrl =
    options.redisUrl ||
    process.env.REDIS_URL ||
    `redis://${process.env.REDIS_HOST || '127.0.0.1'}:${process.env.REDIS_PORT || 6379}`;
  const redisPassword = options.password ?? process.env.REDIS_PASSWORD ?? undefined;
  const safeRedisUrl = sanitizeRedisUrlForLog(redisUrl);
  const connectTimeout = Math.max(200, Number(options.connectTimeoutMs ?? process.env.REDIS_CONNECT_TIMEOUT_MS ?? 2000));
  const maxInitialRetries = Math.max(0, Number(options.maxInitialRetries ?? 1));
  const enableBackgroundReconnect =
    options.enableBackgroundReconnect !== undefined
      ? Boolean(options.enableBackgroundReconnect)
      : process.env.NODE_ENV !== 'test';
  const backgroundRetryMs = Math.max(1000, Number(options.backgroundRetryMs ?? 15000));

  const LocalAdapterClass = io?.of?.('/')?.adapter?.constructor || null;

  let closed = false;
  let pubClient = null;
  let subClient = null;
  let reconnectTimer = null;
  let connecting = false;
  let state = { mode: 'local-fallback', connected: false, adapterAttached: false };

  const restoreLocalAdapter = () => {
    if (state.adapterAttached && LocalAdapterClass && typeof io?.adapter === 'function') {
      try {
        io.adapter(LocalAdapterClass);
      } catch {
        // Ignorar si Socket.IO ya fue cerrado
      }
      state.adapterAttached = false;
    }
  };

  const scheduleBackgroundReconnect = () => {
    if (!enableBackgroundReconnect || closed || reconnectTimer) {
      return;
    }
    reconnectTimer = setTimeout(async () => {
      reconnectTimer = null;
      if (closed || state.connected) return;
      const ok = await attemptConnect(true);
      if (!ok && !closed) {
        scheduleBackgroundReconnect();
      }
    }, backgroundRetryMs);
    if (typeof reconnectTimer.unref === 'function') {
      reconnectTimer.unref();
    }
  };

  const attemptConnect = async (isBackground = false) => {
    if (closed || connecting) return false;
    connecting = true;

    let initialHandshakePending = true;
    const candidatePub = createClient({
      url: redisUrl,
      ...(redisPassword ? { password: redisPassword } : {}),
      socket: {
        connectTimeout,
        reconnectStrategy: (retries) => {
          if (closed) {
            return new Error('Redis client closed');
          }
          if (initialHandshakePending && retries >= maxInitialRetries) {
            return new Error(`Redis no disponible tras ${retries + 1} intento(s) iniciales`);
          }
          return Math.min((retries + 1) * 500, 10000);
        },
      },
    });

    const candidateSub = candidatePub.duplicate();

    const handleRuntimeError = (clientName) => (err) => {
      if (state.connected) {
        logger.warn(
          `[Socket.io - Redis] Desconexión detectada en ${clientName} (${err.message}). Restaurando fallback local en memoria...`
        );
        state.connected = false;
        state.mode = 'local-fallback';
        restoreLocalAdapter();
      }
    };

    candidatePub.on('error', handleRuntimeError('pubClient'));
    candidateSub.on('error', handleRuntimeError('subClient'));

    candidatePub.on('ready', () => {
      if (!initialHandshakePending && !closed && !state.connected && candidateSub.isReady) {
        try {
          io.adapter(createAdapter(candidatePub, candidateSub));
          state.adapterAttached = true;
          state.connected = true;
          state.mode = 'redis';
          logger.info(`[Socket.io - Redis] Reconexión activa con Redis (${safeRedisUrl}). Modo distribuido restaurado.`);
        } catch {
          // Mantener fallback local si Socket.IO ya se cerró
        }
      }
    });

    let timeoutHandle = null;
    try {
      const timeoutPromise = new Promise((_, reject) => {
        timeoutHandle = setTimeout(() => {
          reject(new Error(`Timeout de conexión Redis (${connectTimeout} ms)`));
        }, connectTimeout);
        if (typeof timeoutHandle.unref === 'function') {
          timeoutHandle.unref();
        }
      });

      await Promise.race([
        Promise.all([candidatePub.connect(), candidateSub.connect()]),
        timeoutPromise,
      ]);

      if (timeoutHandle) clearTimeout(timeoutHandle);
      initialHandshakePending = false;

      if (closed) {
        await Promise.all([safeDisconnect(candidatePub), safeDisconnect(candidateSub)]);
        return false;
      }

      pubClient = candidatePub;
      subClient = candidateSub;
      io.adapter(createAdapter(pubClient, subClient));
      state.adapterAttached = true;
      state.connected = true;
      state.mode = 'redis';
      logger.info(`[Socket.io - Redis] Adaptador Pub/Sub acoplado correctamente en ${safeRedisUrl}`);
      return true;
    } catch (err) {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      initialHandshakePending = false;
      await Promise.all([safeDisconnect(candidatePub), safeDisconnect(candidateSub)]);
      state.connected = false;
      state.mode = 'local-fallback';
      restoreLocalAdapter();
      if (!isBackground) {
        logger.warn(
          `[Socket.io - Redis] Redis no disponible al iniciar (${err.message}). Continuando con fallback local en memoria.`
        );
      }
      return false;
    } finally {
      connecting = false;
    }
  };

  const connectedAtBoot = await attemptConnect(false);
  if (!connectedAtBoot) {
    scheduleBackgroundReconnect();
  }

  const close = async () => {
    closed = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    const pubToClose = pubClient;
    const subToClose = subClient;
    pubClient = null;
    subClient = null;
    try {
      if (pubToClose?.isOpen) await pubToClose.quit();
    } catch {
      await safeDisconnect(pubToClose);
    }
    try {
      if (subToClose?.isOpen) await subToClose.quit();
    } catch {
      await safeDisconnect(subToClose);
    }
  };

  return {
    get mode() {
      return state.mode;
    },
    get isRedisConnected() {
      return state.connected;
    },
    get pubClient() {
      return pubClient;
    },
    get subClient() {
      return subClient;
    },
    close,
  };
}

module.exports = { attachRedisAdapter, sanitizeRedisUrlForLog };
