import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  DRAFT_PREFIX,
  getDraftOwnerId,
  getDraftKey,
  readDraftValue,
  writeDraftValue,
  clearDrafts,
  clearAllDrafts,
} from './useDraftState.js';
import { limpiarSesion, guardarSesion } from '../services/authService.js';
import { renovarTokenCompartidoWs } from './useWebSocket.js';

const createMemoryStorage = () => {
  const map = new Map();
  return {
    get length() {
      return map.size;
    },
    key: (idx) => Array.from(map.keys())[idx] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
    _map: map,
  };
};

const createFakeJwt = (payload) => {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(
    JSON.stringify({
      tokenUse: 'access',
      exp: Math.floor(Date.now() / 1000) + 3600,
      ...payload,
    }),
  ).toString('base64url');
  return `${header}.${body}.sig`;
};

describe('TAL-188: Aislamiento por usuario y limpieza de borradores al cerrar o cambiar de sesión', () => {
  let mockLocalStorage;
  let originalLocalStorage;
  let originalWindow;

  beforeEach(() => {
    mockLocalStorage = createMemoryStorage();
    originalLocalStorage = globalThis.localStorage;
    originalWindow = globalThis.window;

    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: mockLocalStorage,
    });
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        atob: (str) => Buffer.from(str, 'base64').toString('binary'),
        dispatchEvent: () => true,
        location: { pathname: '/incidencias/nueva', href: '/incidencias/nueva' },
      },
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: originalLocalStorage,
    });
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: originalWindow,
    });
  });

  test('aísla borradores por usuario autenticado e impide que otro usuario lea borradores ajenos', () => {
    mockLocalStorage.setItem('usuario', JSON.stringify({ id_usuario: 'usr-A', correo: 'a@uct.cl' }));
    assert.equal(getDraftOwnerId(), 'usr-a');
    assert.equal(getDraftKey('incidencia', 'titulo'), `${DRAFT_PREFIX}usr-a:incidencia:titulo`);

    assert.equal(writeDraftValue('incidencia', 'titulo', 'Falla confidencial usuario A'), true);
    assert.equal(readDraftValue('incidencia', 'titulo'), 'Falla confidencial usuario A');

    // Cambiar de usuario sin haber borrado manualmente el borrador previo
    mockLocalStorage.setItem('usuario', JSON.stringify({ id_usuario: 'usr-B', correo: 'b@uct.cl' }));
    assert.equal(getDraftOwnerId(), 'usr-b');
    assert.equal(readDraftValue('incidencia', 'titulo'), undefined);

    // Sin usuario en sesión no lee ni persiste borradores
    mockLocalStorage.removeItem('usuario');
    assert.equal(getDraftOwnerId(), null);
    assert.equal(writeDraftValue('incidencia', 'titulo', 'No debe guardarse'), false);
    assert.equal(readDraftValue('incidencia', 'titulo'), undefined);
  });

  test('clearDrafts limpia solo el formulario indicado (claves con usuario y heredadas) y clearAllDrafts limpia todo', () => {
    mockLocalStorage.setItem('usuario', JSON.stringify({ id_usuario: 'usr-A' }));
    writeDraftValue('incidencia', 'titulo', 'Falla 1');
    writeDraftValue('mantenimiento', 'idActivo', 'act-1');
    mockLocalStorage.setItem('draft:incidencia:descripcion', JSON.stringify('Borrador heredado'));
    mockLocalStorage.setItem('preferencia_tema', 'claro');

    clearDrafts('incidencia');
    assert.equal(readDraftValue('incidencia', 'titulo'), undefined);
    assert.equal(mockLocalStorage.getItem('draft:incidencia:descripcion'), null);
    assert.equal(readDraftValue('mantenimiento', 'idActivo'), 'act-1');
    assert.equal(mockLocalStorage.getItem('preferencia_tema'), 'claro');

    clearAllDrafts();
    assert.equal(readDraftValue('mantenimiento', 'idActivo'), undefined);
    assert.equal(mockLocalStorage.getItem('preferencia_tema'), 'claro');
  });

  test('limpiarSesion() elimina todos los borradores al cerrar sesión', async () => {
    mockLocalStorage.setItem('token', createFakeJwt({ sub: 'usr-A' }));
    mockLocalStorage.setItem('usuario', JSON.stringify({ id_usuario: 'usr-A', nombre: 'Ana' }));
    writeDraftValue('incidencia', 'titulo', 'Falla antes de logout');
    mockLocalStorage.setItem('draft:asignacion:tecnicoId', JSON.stringify('tec-99'));

    await limpiarSesion();

    assert.equal(mockLocalStorage.getItem('token'), null);
    assert.equal(mockLocalStorage.getItem('usuario'), null);
    const remainingDrafts = Array.from(mockLocalStorage._map.keys()).filter((k) =>
      k.startsWith(DRAFT_PREFIX),
    );
    assert.deepEqual(remainingDrafts, []);
  });

  test('guardarSesion() conserva borradores al renovar token del mismo usuario (TAL-188) y los limpia al cambiar de usuario', () => {
    const tokenA1 = createFakeJwt({ sub: 'usr-A', rol: 'REPORTANTE' });
    guardarSesion({
      accessToken: tokenA1,
      usuario: { id_usuario: 'usr-A', nombre: 'Ana', correo: 'ana@uct.cl' },
    });
    writeDraftValue('incidencia', 'titulo', 'Borrador persistente de Ana');

    // Mismo usuario renovando sesión -> el borrador se conserva intacto (Kill Switch / refresh)
    const tokenA2 = createFakeJwt({ sub: 'usr-A', rol: 'REPORTANTE' });
    guardarSesion({
      accessToken: tokenA2,
      usuario: { id_usuario: 'usr-A', nombre: 'Ana', correo: 'ana@uct.cl' },
    });
    assert.equal(readDraftValue('incidencia', 'titulo'), 'Borrador persistente de Ana');

    // Usuario diferente iniciando sesión -> borradores previos eliminados
    const tokenB = createFakeJwt({ sub: 'usr-B', rol: 'TECNICO' });
    guardarSesion({
      accessToken: tokenB,
      usuario: { id_usuario: 'usr-B', nombre: 'Carlos', correo: 'carlos@uct.cl' },
    });
    const remainingDrafts = Array.from(mockLocalStorage._map.keys()).filter((k) =>
      k.startsWith(DRAFT_PREFIX),
    );
    assert.deepEqual(remainingDrafts, []);
    assert.equal(readDraftValue('incidencia', 'titulo'), undefined);
  });

  test('renovarTokenCompartidoWs limpia borradores si el servidor responde 401', async () => {
    mockLocalStorage.setItem('token', 'expired-token');
    mockLocalStorage.setItem('usuario', JSON.stringify({ id_usuario: 'usr-A' }));
    writeDraftValue('incidencia', 'titulo', 'Borrador en sesión expirada');

    const res = await renovarTokenCompartidoWs({
      wsUrl: 'http://localhost:3000',
      fetchFn: async () => ({ ok: false, status: 401 }),
      storage: mockLocalStorage,
      windowObj: globalThis.window,
      sharedState: { promise: null },
    });

    assert.equal(res, null);
    const remainingDrafts = Array.from(mockLocalStorage._map.keys()).filter((k) =>
      k.startsWith(DRAFT_PREFIX),
    );
    assert.deepEqual(remainingDrafts, []);
  });
});
