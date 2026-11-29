import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  haCompletadoRecorrido,
  obtenerClaveStorageTour,
  obtenerPasosTourPorPermisos,
  registrarFinalizacionRecorrido,
} from './userTourStorage.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const crearLocalStorageFalso = ({ falla = false } = {}) => {
  const datos = new Map();
  return {
    getItem: (clave) => {
      if (falla) throw new Error('SecurityError');
      return datos.has(clave) ? datos.get(clave) : null;
    },
    setItem: (clave, valor) => {
      if (falla) throw new Error('QuotaExceededError');
      datos.set(clave, String(valor));
    },
  };
};

const conPermisos = (lista) => (permiso) => {
  const requeridos = Array.isArray(permiso) ? permiso : [permiso];
  return requeridos.some((p) => lista.includes(p));
};

test('TAL-206: la clave de storage usa el mismo identificador que Layout (id, id_usuario, sub, correo)', () => {
  assert.equal(obtenerClaveStorageTour({ sub: 'u-1' }), 'inframe_tour_completed_u-1');
  assert.equal(obtenerClaveStorageTour({ correo: 'a@uct.cl' }), 'inframe_tour_completed_a@uct.cl');
  assert.equal(obtenerClaveStorageTour(null), 'inframe_tour_completed_usuario_general');
});

test('TAL-206: persistencia por usuario y tolerancia a localStorage bloqueado (try/catch)', () => {
  globalThis.window = { localStorage: crearLocalStorageFalso() };
  const usuario = { id: 'u-10' };
  assert.equal(haCompletadoRecorrido(usuario), false);
  assert.equal(registrarFinalizacionRecorrido(usuario), true);
  assert.equal(haCompletadoRecorrido(usuario), true);
  assert.equal(haCompletadoRecorrido({ id: 'otro' }), false);

  globalThis.window = { localStorage: crearLocalStorageFalso({ falla: true }) };
  assert.doesNotThrow(() => registrarFinalizacionRecorrido(usuario));
  assert.equal(registrarFinalizacionRecorrido(usuario), false);
  assert.equal(haCompletadoRecorrido(usuario), false);

  delete globalThis.window;
});

test('TAL-206 (PBAC puro): los pasos dependen solo de permisos, no del nombre del rol', () => {
  const idsReportante = obtenerPasosTourPorPermisos(
    conPermisos(['incidencias:ver', 'incidencias:crear']),
  ).map((p) => p.identificador);
  assert.ok(idsReportante.includes('reportar-incidencia'));
  assert.ok(idsReportante.includes('trazabilidad-activo'), 'REPORTANTE debe conocer Trazabilidad');
  assert.ok(!idsReportante.includes('gestion-usuarios'));
  assert.ok(!idsReportante.includes('bitacora-auditoria'));

  // Rol personalizado con permisos válidos de la matriz PBAC
  const idsPersonalizado = obtenerPasosTourPorPermisos(
    conPermisos(['usuarios:gestionar', 'ordenes:asignar']),
  ).map((p) => p.identificador);
  assert.ok(idsPersonalizado.includes('gestion-usuarios'));
  assert.ok(idsPersonalizado.includes('bitacora-auditoria'), 'usuarios:gestionar habilita Auditoría');
  assert.ok(idsPersonalizado.includes('triaje-asignacion'));
});

test('TAL-206: sin permisos solo quedan pasos transversales y no hay selectores repetidos consecutivos', () => {
  const pasos = obtenerPasosTourPorPermisos(() => false);
  const ids = pasos.map((p) => p.identificador);
  assert.deepEqual(ids, [
    'bienvenida',
    'trazabilidad-activo',
    'transversal-cola-offline',
    'transversal-perfil-sesion',
  ]);

  const admin = obtenerPasosTourPorPermisos(
    conPermisos([
      'incidencias:ver',
      'incidencias:crear',
      'ordenes:diagnosticar',
      'ordenes:asignar',
      'mantenimientos:crear',
      'activos:gestionar',
      'estadisticas:ver',
      'usuarios:gestionar',
    ]),
  );
  assert.equal(new Set(admin.map((p) => p.identificador)).size, admin.length, 'sin pasos duplicados');
});

test('TAL-206 (teclado): UserTourGuide no secuestra Enter, integra useFocusTrap y no hace scrollIntoView en el listener de scroll', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../components/UserTourGuide.jsx'), 'utf8');
  assert.doesNotMatch(src, /key === 'Enter'/, 'No debe interceptar Enter');
  assert.match(src, /useFocusTrap/, 'Debe integrar useFocusTrap');
  assert.doesNotMatch(src, /nombreRol\s*===/, 'No debe acoplarse al nombre del rol');
  const listenerScroll = src.match(/addEventListener\('scroll', ([a-zA-Z]+)/);
  assert.equal(listenerScroll?.[1], 'medirCoordenadasObjetivo', 'El listener de scroll solo debe medir coordenadas');
});
