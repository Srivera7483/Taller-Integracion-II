import axios from 'axios';
import {
  guardarActivosOffline,
  obtenerActivosOffline,
  obtenerActivoPorIdOffline,
  guardarOrdenesOffline,
  obtenerOrdenesOffline,
  obtenerOrdenPorIdOffline,
  guardarEstadosOffline,
  obtenerEstadosOffline,
  encolarAccionOffline,
  eliminarAccionOffline,
  limpiarDatosOffline,
} from './storage/offlineDb.js';
import { limpiarActivoTrazabilidadSesion } from '../utils/trazabilidadSessionStorage.js';
import { clearAllDrafts } from '../hooks/useDraftState.js';

export const MAX_RETRIES = 3;
export const RETRY_DELAYS = [1000, 2000, 4000]; // 1s, 2s, 4s de backoff exponencial
export let currentRetryDelays = [...RETRY_DELAYS];

export const setTestRetryDelays = (delays) => {
  currentRetryDelays = Array.isArray(delays) ? delays : [...RETRY_DELAYS];
};

export const resetTestRetryDelays = () => {
  currentRetryDelays = [...RETRY_DELAYS];
};

const rawBaseUrl = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_URL) || 'http://localhost:3000/api/v1';
const cleanBaseUrl = rawBaseUrl.replace(/\/+$/, '');
const normalizedBaseUrl = cleanBaseUrl.endsWith('/api') ? `${cleanBaseUrl}/v1` : cleanBaseUrl;

const api = axios.create({
  baseURL: normalizedBaseUrl,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

let isRefreshing = false;
let failedQueue = [];

const processQueue = (error, token = null) => {
  failedQueue.forEach((promise) => {
    if (error) promise.reject(error);
    else promise.resolve(token);
  });
  failedQueue = [];
};

/**
 * Obtiene la ruta o pantalla actual del navegador de forma segura.
 */
export const getCurrentScreen = () => {
  if (typeof window !== 'undefined' && window.location && window.location.pathname) {
    return window.location.pathname;
  }
  return '/';
};

/**
 * Determina si el método HTTP es idempotente (GET, HEAD, OPTIONS).
 */
export const isIdempotentMethod = (method = '') => {
  const m = String(method).toUpperCase();
  return m === 'GET' || m === 'HEAD' || m === 'OPTIONS';
};

/**
 * Identifica si un error es consecuencia de un fallo de red o timeout.
 */
export const isNetworkOrTimeoutError = (error) => {
  if (!error) return false;
  if (axios.isCancel(error) || error.name === 'CanceledError' || error.code === 'ERR_CANCELED') {
    return false;
  }
  if (error.code === 'ERR_NETWORK') return true;
  if (error.code === 'ECONNABORTED') return true;
  if (typeof error.message === 'string' && error.message.toLowerCase().includes('timeout')) {
    return true;
  }
  if (!error.response && Boolean(error.request)) return true;
  if (error.message === 'Network Error') return true;
  return false;
};

const AUTH_ENDPOINT_REGEX = /\/(?:auth|autenticacion)\/(?:login|inicio-sesion|refresh|renovar)(?:\?|$)/i;

/**
 * Reintenta una petición original inyectando el nuevo token de acceso.
 */
const reintentarConToken = (request, token) => {
  request.headers = request.headers || {};
  request.headers.Authorization = `Bearer ${token}`;
  return api(request);
};

/**
 * Limpia el temporizador y el abort controller asociados a un reintento.
 */
const limpiarEntradaReintento = (entry) => {
  if (entry?.timerId) {
    clearTimeout(entry.timerId);
    entry.timerId = null;
  }
  if (entry?.abortController) {
    try {
      entry.abortController.abort();
    } catch {
      // Ignorar fallo al abortar
    }
  }
};

/**
 * Fabrica una instancia estándar de error de cancelación de Axios.
 */
const crearErrorCancelacion = (mensaje) => new axios.CanceledError(mensaje);

/**
 * Suscribe o remueve escuchadores para eventos de recuperación de red.
 */
const gestionarEventosRed = (handler, suscribir = true) => {
  if (typeof window === 'undefined') return;
  const action = suscribir ? 'addEventListener' : 'removeEventListener';
  window[action]('online', handler);
  window[action]('gateway-success', handler);
};

/**
 * Verifica si la URL corresponde a endpoints excluidos de reintentos (auth o health).
 */
export const isExcludedEndpoint = (url = '') => {
  return AUTH_ENDPOINT_REGEX.test(url) || /\/health(?:\?|$)/i.test(url);
};

// ---------------------------------------------------------------------------
// TAL-181: Gestión de Reintentos, Cancelación por Navegación y Pausa de Mutaciones
// ---------------------------------------------------------------------------

const pendingRetries = new Map();
let retrySequence = 0;
const pausedMutations = [];
const inFlightMutations = new Map();

/**
 * Serializa de forma determinista el cuerpo de una petición para deduplicación.
 */
export const serializePayload = (data) => {
  if (!data) return '';
  if (typeof data === 'string') return data;
  if (typeof FormData !== 'undefined' && data instanceof FormData) {
    const entries = [];
    for (const [k, v] of data.entries()) {
      entries.push(`${k}:${typeof v === 'object' && v?.name ? v.name : String(v)}`);
    }
    return entries.sort().join('&');
  }
  try {
    return JSON.stringify(data);
  } catch {
    return String(data);
  }
};

/**
 * Criterio 2: Cancela reintentos pendientes y mutaciones pausadas cuando el usuario navega a otra pantalla.
 */
export const cancelPendingRetries = (targetScreen = null) => {
  const currentScreen = targetScreen || getCurrentScreen();
  const debeCancelar = (screen) => !targetScreen || screen !== currentScreen;

  // Cancelar reintentos en backoff
  for (const [id, entry] of pendingRetries.entries()) {
    if (debeCancelar(entry.screen)) {
      limpiarEntradaReintento(entry);
      entry.reject(
        crearErrorCancelacion(
          `Reintento cancelado: el usuario navegó a otra pantalla (${currentScreen}).`
        )
      );
      pendingRetries.delete(id);
    }
  }

  // Cancelar mutaciones en pausa si se navegó a otra pantalla
  for (let i = pausedMutations.length - 1; i >= 0; i--) {
    const entry = pausedMutations[i];
    if (debeCancelar(entry.screen)) {
      entry.reject(
        crearErrorCancelacion(
          `Solicitud mutante cancelada: el usuario navegó a otra pantalla (${currentScreen}) mientras esperaba conectividad.`
        )
      );
      pausedMutations.splice(i, 1);
    }
  }
};

/**
 * Reanuda inmediatamente todos los reintentos y mutaciones pausadas al restaurarse la conectividad (online).
 */
export const flushPendingRetriesAndMutations = () => {
  const currentScreen = getCurrentScreen();

  // Reanudar reintentos pendientes
  for (const [id, entry] of pendingRetries.entries()) {
    if (entry.screen === currentScreen) {
      if (entry.timerId) {
        clearTimeout(entry.timerId);
        entry.timerId = null;
      }
      pendingRetries.delete(id);
      entry.executeRetry();
    }
  }

  // Liberar mutaciones pausadas
  while (pausedMutations.length > 0) {
    const entry = pausedMutations.shift();
    if (entry.screen === currentScreen) {
      entry.resolve();
    } else {
      entry.reject(
        crearErrorCancelacion(
          `Solicitud mutante cancelada: el usuario navegó a otra pantalla (${currentScreen}).`
        )
      );
    }
  }
};

// Listeners en navegador para reconexión y navegación
if (typeof window !== 'undefined') {
  gestionarEventosRed(flushPendingRetriesAndMutations, true);
  window.addEventListener('popstate', () => {
    cancelPendingRetries(window.location?.pathname);
  });
  window.addEventListener('navigation-change', (event) => {
    cancelPendingRetries(event.detail?.pathname || window.location?.pathname);
  });
}

// Utilidades para pruebas y métricas
export const getActiveRetriesCount = () => pendingRetries.size;
export const getPausedMutationsCount = () => pausedMutations.length;
export const getInFlightMutationsCount = () => inFlightMutations.size;
export const clearAllRetriesAndMutations = () => {
  for (const [, entry] of pendingRetries.entries()) {
    limpiarEntradaReintento(entry);
  }
  pendingRetries.clear();
  pausedMutations.length = 0;
  inFlightMutations.clear();
  void limpiarDatosOffline().catch(() => {});
};

// ---------------------------------------------------------------------------
// TAL-195: Sincronización en Segundo Plano y Lectura Offline con IndexedDB
// ---------------------------------------------------------------------------

/**
 * Normaliza la ruta relativa de un endpoint eliminando prefijos de baseURL y query strings.
 */
const extraerRutaRelativaApi = (rawUrl = '') => {
  const sinBase = String(rawUrl || '')
    .replace(/^https?:\/\/[^/]+/i, '')
    .replace(/^\/api\/v1/i, '')
    .replace(/^\/api/i, '');
  const [pathname = '', queryString = ''] = sinBase.split('?');
  const rutaLimpia = `/${pathname.replace(/^\/+/, '').replace(/\/+$/, '')}`;
  const queryParams = {};
  if (queryString) {
    queryString.split('&').forEach((pair) => {
      const [k, v] = pair.split('=');
      if (k) {
        queryParams[decodeURIComponent(k)] = v !== undefined ? decodeURIComponent(v) : '';
      }
    });
  }
  return { pathname: rutaLimpia, queryString, queryParams };
};

/**
 * Extrae una lista de registros desde distintas convenciones de respuesta del API Gateway.
 */
const extraerColeccionRespuesta = (payload) => {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.datos)) return payload.datos;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.items)) return payload.items;
  return null;
};

/**
 * Construye una colección de respuesta offline compatible tanto con `Array.isArray(res.data)`
 * como con `res.data.datos` y `res.data.data`.
 */
const construirPayloadColeccionOffline = (datos = []) => {
  const coleccion = [...datos];
  Object.defineProperties(coleccion, {
    datos: { value: datos, enumerable: false, configurable: true },
    data: { value: datos, enumerable: false, configurable: true },
    total: { value: datos.length, enumerable: false, configurable: true },
    offline: { value: true, enumerable: false, configurable: true },
  });
  return coleccion;
};

/**
 * Criterio 1 (TAL-195): Al navegar con internet, guarda en segundo plano el catálogo
 * de activos, órdenes/incidencias y estados en IndexedDB (alineado con OpenAPI v1.3.0 y MER).
 */
export const sincronizarRespuestaGetEnIndexedDB = async (response) => {
  if (!response || !response.config || response.fromOfflineCache) return;
  const method = String(response.config.method || 'get').toUpperCase();
  if (method !== 'GET') return;

  const { pathname } = extraerRutaRelativaApi(response.config.url || '');
  const data = response.data;
  if (!data) return;

  // 1. Catálogo de Activos (/activos, /activos/{id_activo}, /activos/codigo-qr/{codigo_qr})
  if (pathname === '/activos') {
    const lista = extraerColeccionRespuesta(data);
    if (Array.isArray(lista) && lista.length > 0) {
      await guardarActivosOffline(lista);
    }
    return;
  }
  const matchActivoQr = pathname.match(/^\/activos\/(?:codigo-qr|qr)\/([^/]+)$/i);
  if (matchActivoQr) {
    const item = data?.datos || data?.data || data;
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      await guardarActivosOffline([item]);
    }
    return;
  }
  const matchActivoDetalle = pathname.match(/^\/activos\/([^/]+)$/i);
  if (matchActivoDetalle && matchActivoDetalle[1] !== 'estados') {
    const item = data?.datos || data?.data || data;
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      await guardarActivosOffline([item]);
    }
    return;
  }

  // 2. Órdenes e Incidencias del Técnico (/incidencias, /ordenes-trabajo, /ordenes)
  if (
    pathname === '/incidencias' ||
    pathname === '/ordenes-trabajo' ||
    pathname === '/ordenes'
  ) {
    const lista = extraerColeccionRespuesta(data);
    if (Array.isArray(lista) && lista.length > 0) {
      await guardarOrdenesOffline(lista);
    }
    return;
  }

  const matchOrdenDetalle = pathname.match(
    /^\/(?:incidencias|ordenes-trabajo|ordenes)\/([^/]+)$/i,
  );
  if (
    matchOrdenDetalle &&
    !['resumen', 'exportar', 'estados', 'asignar'].includes(
      matchOrdenDetalle[1].toLowerCase(),
    )
  ) {
    const item = data?.datos || data?.data || data;
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      await guardarOrdenesOffline([item]);
    }
    return;
  }

  // 3. Catálogo de Estados (/estados-incidencia, /estados-activo, /estados, /incidencias/estados, /activos/estados)
  if (
    pathname === '/estados-incidencia' ||
    pathname === '/estados-activo' ||
    pathname === '/estados' ||
    pathname === '/incidencias/estados' ||
    pathname === '/activos/estados'
  ) {
    const lista = extraerColeccionRespuesta(data);
    if (Array.isArray(lista) && lista.length > 0) {
      const tipo =
        pathname === '/estados-activo' || pathname.startsWith('/activos')
          ? 'activo'
          : 'incidencia';
      await guardarEstadosOffline(lista, tipo);
    }
  }
};

/**
 * Criterio 2 (TAL-195): Si se pierde la conexión, lee los datos desde IndexedDB
 * en lugar de arrojar error de red (alineado con OpenAPI v1.3.0 y MER).
 */
export const intentarLecturaOfflineDesdeIndexedDB = async (config) => {
  if (!config || config.useOfflineCache === false) return null;
  const method = String(config.method || 'get').toUpperCase();
  if (method !== 'GET') return null;

  const { pathname, queryParams } = extraerRutaRelativaApi(config.url || '');
  const params = { ...queryParams, ...(config.params || {}) };

  const crearRespuestaOffline = (payload) => ({
    data: payload,
    status: 200,
    statusText: 'OK (IndexedDB Offline)',
    headers: { 'x-offline-source': 'indexeddb' },
    config,
    fromOfflineCache: true,
  });

  if (pathname === '/activos') {
    const activos = await obtenerActivosOffline(params);
    if (activos.length > 0) {
      return crearRespuestaOffline(construirPayloadColeccionOffline(activos));
    }
    return null;
  }

  const matchActivoQr = pathname.match(/^\/activos\/(?:codigo-qr|qr)\/([^/]+)$/i);
  if (matchActivoQr) {
    const activo = await obtenerActivoPorIdOffline(decodeURIComponent(matchActivoQr[1]));
    if (activo) {
      return crearRespuestaOffline(activo);
    }
    return null;
  }

  const matchActivoDetalle = pathname.match(/^\/activos\/([^/]+)$/i);
  if (matchActivoDetalle && matchActivoDetalle[1] !== 'estados') {
    const activo = await obtenerActivoPorIdOffline(decodeURIComponent(matchActivoDetalle[1]));
    if (activo) {
      return crearRespuestaOffline(activo);
    }
    return null;
  }

  if (pathname === '/incidencias/resumen') {
    const ordenes = await obtenerOrdenesOffline();
    if (ordenes.length > 0) {
      return crearRespuestaOffline({ total: ordenes.length, offline: true });
    }
    return null;
  }

  if (
    pathname === '/incidencias' ||
    pathname === '/ordenes-trabajo' ||
    pathname === '/ordenes'
  ) {
    const ordenes = await obtenerOrdenesOffline(params);
    if (ordenes.length > 0) {
      return crearRespuestaOffline(construirPayloadColeccionOffline(ordenes));
    }
    return null;
  }

  const matchOrdenDetalle = pathname.match(
    /^\/(?:incidencias|ordenes-trabajo|ordenes)\/([^/]+)$/i,
  );
  if (
    matchOrdenDetalle &&
    !['resumen', 'exportar', 'estados', 'asignar'].includes(
      matchOrdenDetalle[1].toLowerCase(),
    )
  ) {
    const orden = await obtenerOrdenPorIdOffline(decodeURIComponent(matchOrdenDetalle[1]));
    if (orden) {
      return crearRespuestaOffline(orden);
    }
    return null;
  }

  if (
    pathname === '/estados-incidencia' ||
    pathname === '/estados-activo' ||
    pathname === '/estados' ||
    pathname === '/incidencias/estados' ||
    pathname === '/activos/estados'
  ) {
    const tipo =
      pathname === '/estados-activo' || pathname.startsWith('/activos')
        ? 'activo'
        : pathname === '/estados-incidencia' || pathname.startsWith('/incidencias')
          ? 'incidencia'
          : null;
    const estados = await obtenerEstadosOffline(tipo);
    if (estados.length > 0) {
      return crearRespuestaOffline(construirPayloadColeccionOffline(estados));
    }
  }

  return null;
};

/**
 * Pausa solicitudes mutantes si el dispositivo se encuentra offline hasta confirmar conectividad,
 * registrándolas además en la tienda `cola_acciones` de IndexedDB (TAL-195).
 */
export const pauseMutatingRequestUntilOnline = (config) => {
  return new Promise((resolve, reject) => {
    const originScreen = config._originScreen || getCurrentScreen();
    let timeoutId = null;
    const offlineActionId = `paused-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

    void encolarAccionOffline({
      id: offlineActionId,
      tipo: 'MUTACION_PAUSADA_OFFLINE',
      metodo: String(config.method || 'POST').toUpperCase(),
      endpoint: config.url || '/',
      payload: config.data || {},
    }).catch(() => {});

    const cleanup = () => {
      if (timeoutId) clearTimeout(timeoutId);
      gestionarEventosRed(handleOnline, false);
      const idx = pausedMutations.indexOf(entry);
      if (idx !== -1) pausedMutations.splice(idx, 1);
      void eliminarAccionOffline(offlineActionId).catch(() => {});
    };

    const handleOnline = () => {
      cleanup();
      const current = getCurrentScreen();
      if (current !== originScreen) {
        reject(
          crearErrorCancelacion(
            `Solicitud mutante cancelada: el usuario navegó de ${originScreen} a ${current} mientras esperaba conectividad.`
          )
        );
      } else {
        resolve(config);
      }
    };

    const entry = {
      config,
      screen: originScreen,
      offlineActionId,
      resolve: handleOnline,
      reject: (err) => {
        cleanup();
        reject(err);
      },
    };

    pausedMutations.push(entry);

    timeoutId = setTimeout(() => {
      cleanup();
      const timeoutError = new Error('Tiempo de espera agotado esperando conectividad para la solicitud.');
      timeoutError.code = 'ERR_NETWORK';
      reject(timeoutError);
    }, 30000);

    gestionarEventosRed(handleOnline, true);
  });
};

// ---------------------------------------------------------------------------
// Prevención de Duplicación en Vuelo para Peticiones Mutantes (Criterio 3)
// ---------------------------------------------------------------------------
const wrapMutatingMethod = (methodName) => {
  const originalMethod = api[methodName].bind(api);
  api[methodName] = function (url, data, config) {
    const isExcluded = isExcludedEndpoint(url || '') || config?.skipDeduplication === true;
    if (isExcluded) {
      return originalMethod(url, data, config);
    }
    const deduplicationKey = `${methodName.toUpperCase()}:${url}:${serializePayload(data)}`;
    if (inFlightMutations.has(deduplicationKey)) {
      return inFlightMutations.get(deduplicationKey);
    }
    const promise = originalMethod(url, data, config).finally(() => {
      inFlightMutations.delete(deduplicationKey);
    });
    inFlightMutations.set(deduplicationKey, promise);
    return promise;
  };
};

wrapMutatingMethod('post');
wrapMutatingMethod('put');
wrapMutatingMethod('patch');
wrapMutatingMethod('delete');

// Interceptor de peticiones
api.interceptors.request.use(
  async (config) => {
    // Si la petición envía FormData, dejar que el navegador/cliente calcule el boundary multipart
    if (typeof FormData !== 'undefined' && config.data instanceof FormData) {
      delete config.headers['Content-Type'];
    }

    const token = typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null;
    if (token && !config.headers.Authorization) {
      config.headers.Authorization = `Bearer ${token}`;
    }

    if (!config._originScreen) {
      config._originScreen = getCurrentScreen();
    }

    const method = String(config.method || 'get').toUpperCase();
    const isMutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
    const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;

    if (isMutating && isOffline && !isExcludedEndpoint(config.url || '')) {
      await pauseMutatingRequestUntilOnline(config);
    }

    return config;
  },
  (error) => Promise.reject(error),
);

// Interceptor de respuestas (Refresh token 401, Política de Reintento TAL-181 y Catálogo Offline TAL-195)
api.interceptors.response.use(
  (response) => {
    void sincronizarRespuestaGetEnIndexedDB(response).catch(() => {});
    return response;
  },
  async (error) => {
    const originalRequest = error.config;
    if (!originalRequest) {
      return Promise.reject(error);
    }

    const isAuthEndpoint = AUTH_ENDPOINT_REGEX.test(originalRequest?.url || '');

  // 1. Manejo de expiración de sesión (401 Unauthorized) con Refresh Token
    if (error.response && error.response.status === 401 && !originalRequest._retry && !isAuthEndpoint) {
      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        })
          .then((newAccessToken) => reintentarConToken(originalRequest, newAccessToken))
          .catch((refreshError) => Promise.reject(refreshError));
      }

      originalRequest._retry = true;
      isRefreshing = true;

      try {
        const storedRefresh =
          typeof localStorage !== 'undefined'
            ? localStorage.getItem('refreshToken') || localStorage.getItem('refresh_token')
            : null;
        const refreshPayload = storedRefresh ? { refreshToken: storedRefresh } : {};

        let refreshResponse;
        try {
          refreshResponse = await axios.post(
            `${api.defaults.baseURL}/autenticacion/renovar-token`,
            refreshPayload,
            {
              withCredentials: true,
              headers: { 'Content-Type': 'application/json' },
            },
          );
        } catch (refreshEndpointErr) {
          if (refreshEndpointErr.response?.status === 404) {
            refreshResponse = await axios.post(
              `${api.defaults.baseURL}/auth/refresh`,
              refreshPayload,
              {
                withCredentials: true,
                headers: { 'Content-Type': 'application/json' },
              },
            );
          } else {
            throw refreshEndpointErr;
          }
        }

        const newAccessToken =
          refreshResponse.data?.accessToken ||
          refreshResponse.data?.token ||
          refreshResponse.data?.access_token;

        if (!newAccessToken) {
          throw new Error('El endpoint de refresh no retorno un access token valido.');
        }

        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('token', newAccessToken);
          const nextRefresh =
            refreshResponse.data?.refreshToken || refreshResponse.data?.refresh_token;
          if (nextRefresh) {
            localStorage.setItem('refreshToken', nextRefresh);
            localStorage.removeItem('refresh_token');
          }
        }
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('tecnico-cambiado'));
        }

        processQueue(null, newAccessToken);
        return reintentarConToken(originalRequest, newAccessToken);
      } catch (refreshError) {
        processQueue(refreshError, null);
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem('token');
          localStorage.removeItem('refreshToken');
          localStorage.removeItem('refresh_token');
          localStorage.removeItem('usuario');
          clearAllDrafts(localStorage);
        }
        limpiarActivoTrazabilidadSesion();
        void limpiarDatosOffline().catch(() => {});
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('tecnico-cambiado'));
          window.dispatchEvent(
            new CustomEvent('sesion-expirada', {
              detail: { motivo: 'refresh_invalido_o_expirado' },
            }),
          );
          if (!window.location.pathname.startsWith('/login')) {
            window.location.href = '/login?expirado=true';
          }
        }
        return Promise.reject(refreshError);
      } finally {
        isRefreshing = false;
      }
    }

    // 2. TAL-181: Política de Reintento Automático con Backoff Exponencial (1s, 2s, 4s)
    const method = String(originalRequest.method || 'get').toUpperCase();
    const isIdempotent = isIdempotentMethod(method);
    const isRetryableError = isNetworkOrTimeoutError(error);
    const isExcluded = isExcludedEndpoint(originalRequest.url || '') || originalRequest.skipRetry === true;

    // Criterio 3: Las solicitudes mutantes que fallaron NO se reintentan para evitar duplicaciones
    if (!isIdempotent) {
      return Promise.reject(error);
    }

    // Si es idempotente, falló por red/timeout y no está excluida
    if (isRetryableError && !isExcluded) {
      const currentRetry = (originalRequest._retryCount || 0) + 1;

      // Criterio 1: Se reintentan hasta un máximo de 3 veces
      if (currentRetry <= MAX_RETRIES) {
        originalRequest._retryCount = currentRetry;

        // Criterio 2: Validar si el usuario ya navegó a otra pantalla antes de programar
        const originScreen = originalRequest._originScreen || getCurrentScreen();
        const currentScreen = getCurrentScreen();
        if (originScreen !== currentScreen) {
          return Promise.reject(
            crearErrorCancelacion(
              `Reintento cancelado: el usuario navegó a otra pantalla (${currentScreen}).`
            )
          );
        }

        const delayMs = currentRetryDelays[currentRetry - 1] ?? currentRetryDelays[currentRetryDelays.length - 1];

        return new Promise((resolve, reject) => {
          const retryId = ++retrySequence;
          const abortController = typeof AbortController !== 'undefined' ? new AbortController() : null;

          if (abortController) {
            if (originalRequest.signal && originalRequest.signal.aborted) {
              return reject(crearErrorCancelacion('Petición cancelada por el usuario.'));
            }
            originalRequest.signal = abortController.signal;
          }

          const executeRetry = () => {
            const activeScreen = getCurrentScreen();
            if (originScreen !== activeScreen) {
              return reject(
                crearErrorCancelacion(
                  `Reintento cancelado: el usuario navegó de ${originScreen} a ${activeScreen}.`
                )
              );
            }
            api(originalRequest).then(resolve).catch(reject);
          };

          const timerId = setTimeout(() => {
            pendingRetries.delete(retryId);
            executeRetry();
          }, delayMs);

          pendingRetries.set(retryId, {
            id: retryId,
            screen: originScreen,
            timerId,
            abortController,
            executeRetry,
            reject,
          });
        });
      }
    }

    // 3. TAL-195 (Criterio 2): Si falló por pérdida de conexión, leer desde IndexedDB en lugar de arrojar error
    if (isRetryableError) {
      try {
        const offlineResponse = await intentarLecturaOfflineDesdeIndexedDB(originalRequest);
        if (offlineResponse) {
          return offlineResponse;
        }
      } catch {
        // Si IndexedDB no está disponible o no tiene datos, continuar con el rechazo estándar
      }
    }

    return Promise.reject(error);
  },
);

export default api;
