import test from 'node:test';
import assert from 'node:assert/strict';
import {
  debeRecibirNotificacion,
  normalizarEventoNotificacion,
  generarClaveDeduplicacion,
  agregarNotificacionSinDuplicados,
  ordenarNotificacionesPorFechaDesc,
  hidratarNotificacionesDesdeApi,
} from './notificaciones.js';

const supervisor = { id_usuario: 'sup-1', rol: 'SUPERVISOR' };
const admin = { id_usuario: 'adm-1', rol: 'ADMINISTRADOR' };
const tecnicoA = { id_usuario: 'tec-a', rol: 'TECNICO' };
const tecnicoB = { id_usuario: 'tec-b', rol: 'TECNICO' };
const reportante = { id_usuario: 'rep-1', rol: 'REPORTANTE' };
const otroReportante = { id_usuario: 'rep-2', rol: 'REPORTANTE' };

test('Notificaciones: cambios de estado llegan al reportante, al técnico responsable y a supervisores/admins', () => {
  const payloadEstado = {
    id_incidencia: 'inc-100',
    id_reportante: 'rep-1',
    titulo: 'Proyector sin imagen en C101',
    nuevo_estado: 'RESUELTA',
    usuario_responsable: 'tec-a',
    tipo_evento: 'CAMBIO_ESTADO',
  };

  assert.equal(debeRecibirNotificacion(payloadEstado, 'incidencia_actualizada', reportante), true);
  assert.equal(debeRecibirNotificacion(payloadEstado, 'incidencia_actualizada', tecnicoA), true);
  assert.equal(debeRecibirNotificacion(payloadEstado, 'incidencia_actualizada', supervisor), true);
  assert.equal(debeRecibirNotificacion(payloadEstado, 'incidencia_actualizada', admin), true);
  assert.equal(debeRecibirNotificacion(payloadEstado, 'incidencia_actualizada', tecnicoB), false);
  assert.equal(debeRecibirNotificacion(payloadEstado, 'incidencia_actualizada', otroReportante), false);
});

test('Notificaciones: cambios de prioridad se muestran a supervisores/admins con clave única por nivel', () => {
  const payloadAlta = {
    id_incidencia: 'inc-200',
    titulo: 'Fuga de agua',
    prioridad: 'alta',
    accion: 'CAMBIO_PRIORIDAD',
    cambio_prioridad: true,
    tipo_evento: 'CAMBIO_ESTADO',
  };
  const payloadCritica = {
    ...payloadAlta,
    prioridad: 'critica',
  };

  assert.equal(debeRecibirNotificacion(payloadAlta, 'incidencia_actualizada', supervisor), true);
  assert.equal(debeRecibirNotificacion(payloadAlta, 'incidencia_actualizada', admin), true);
  assert.equal(debeRecibirNotificacion(payloadAlta, 'incidencia_actualizada', tecnicoA), false);
  assert.equal(debeRecibirNotificacion(payloadAlta, 'incidencia_actualizada', reportante), false);

  const keyAlta = generarClaveDeduplicacion(payloadAlta, 'incidencia_actualizada');
  const keyCritica = generarClaveDeduplicacion(payloadCritica, 'incidencia_actualizada');
  assert.notEqual(keyAlta, keyCritica);

  const notifCritica = normalizarEventoNotificacion(payloadCritica, 'incidencia_actualizada', supervisor);
  assert.equal(notifCritica.titulo, 'Prioridad actualizada');
  assert.match(notifCritica.mensaje, /Crítica/);
});

test('Notificaciones: asignación y reasignación de orden llegan solo al técnico asignado, supervisores y admins', () => {
  const payloadOrden = {
    id_incidencia: 'inc-300',
    id_orden: 'ord-300',
    titulo: 'Switch sin enlace',
    id_tecnico: 'tec-a',
    nombre_tecnico: 'Eduardo Necul',
    nuevo_estado: 'ASIGNADA',
    tipo_evento: 'ASIGNACION_ORDEN',
    es_reasignacion: false,
  };

  assert.equal(debeRecibirNotificacion(payloadOrden, 'incidencia_actualizada', tecnicoA), true);
  assert.equal(debeRecibirNotificacion(payloadOrden, 'incidencia_actualizada', tecnicoB), false);
  assert.equal(debeRecibirNotificacion(payloadOrden, 'incidencia_actualizada', reportante), false);
  assert.equal(debeRecibirNotificacion(payloadOrden, 'incidencia_actualizada', supervisor), true);

  const notifTecnico = normalizarEventoNotificacion(payloadOrden, 'incidencia_actualizada', tecnicoA);
  assert.equal(notifTecnico.titulo, 'Asignación de orden');
  assert.match(notifTecnico.mensaje, /Te han asignado/);
});

test('Notificaciones: ordena siempre de la más reciente a la más antigua al hidratar e insertar', () => {
  const nAntigua = {
    id: 'n-1',
    claveDeduplicacion: 'k-1',
    timestamp: '2026-11-28T10:00:00.000Z',
  };
  const nMedia = {
    id: 'n-2',
    claveDeduplicacion: 'k-2',
    timestamp: '2026-11-30T15:00:00.000Z',
  };
  const nReciente = {
    id: 'n-3',
    claveDeduplicacion: 'k-3',
    timestamp: '2026-12-01T18:30:00.000Z',
  };

  // Simula hidratación iterando sobre un arreglo ya ordenado descendente (antes invertía el orden)
  let lista = [];
  for (const alerta of [nReciente, nMedia, nAntigua]) {
    lista = agregarNotificacionSinDuplicados(lista, alerta);
  }

  assert.deepEqual(
    lista.map((n) => n.id),
    ['n-3', 'n-2', 'n-1'],
  );

  // También corrige listas previamente desordenadas provenientes de localStorage
  const reparada = ordenarNotificacionesPorFechaDesc([nAntigua, nReciente, nMedia]);
  assert.deepEqual(
    reparada.map((n) => n.id),
    ['n-3', 'n-2', 'n-1'],
  );
});

test('Notificaciones: hidratarNotificacionesDesdeApi incluye cambios de estado clave (Resuelta, Verificada, Cerrada)', async () => {
  const clienteApiMock = {
    get: async (url) => {
      if (url.startsWith('/ordenes-trabajo')) {
        return { data: { data: [] } };
      }
      return {
        data: {
          datos: [
            {
              id_incidencia: 'inc-res-1',
              titulo: 'Falla eléctrica en Lab 2',
              id_reportante: 'rep-1',
              fecha_creacion: '2026-12-01T10:00:00.000Z',
              fecha_ultimo_cambio: '2026-12-01T15:00:00.000Z',
              nombre_usuario_ultimo_cambio: 'Matías Rojas',
              estado: { id_estado: 6, nombre_estado: 'Resuelta' },
            },
            {
              id_incidencia: 'inc-pend-2',
              titulo: 'Proyector descalibrado',
              id_reportante: 'rep-1',
              fecha_creacion: '2026-12-01T12:00:00.000Z',
              estado: { id_estado: 1, nombre_estado: 'Pendiente de revisión' },
            },
          ],
        },
      };
    },
  };

  const resultado = await hidratarNotificacionesDesdeApi(supervisor, clienteApiMock);

  assert.equal(resultado.length, 3);
  // Más reciente primero: Resuelta (15:00) -> Nueva inc-pend-2 (12:00) -> Nueva inc-res-1 (10:00)
  assert.equal(resultado[0].tipo, 'estado');
  assert.match(resultado[0].mensaje, /Resuelta/);
  assert.match(resultado[0].detalle, /Matías Rojas/);
  assert.equal(resultado[1].idReferencia, 'inc-pend-2');
  assert.equal(resultado[2].idReferencia, 'inc-res-1');
});
