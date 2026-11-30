import test from 'node:test';
import assert from 'node:assert/strict';
import {
  construirEventosDeIncidencia,
  enriquecerResponsablesTrazabilidad,
  filtrarActivosTrazabilidad,
} from './trazabilidadService.js';

test('Fix 1 (Trazabilidad): filtrarActivosTrazabilidad busca sin distinguir tildes, por QR, nombre, ubicación, categoría y estado', () => {
  const activos = [
    {
      id: 'UCT-PRJ-01',
      codigoQr: 'UCT-PRJ-01',
      nombre: 'Proyector Epson Salón B',
      categoria: 'AUDIOVISUAL',
      ubicacion: 'Edificio Norte - Sala 204',
      estado: 'OPERATIVO',
      modelo: 'PowerLite L520U',
      numeroSerie: 'SN-EPS-001',
    },
    {
      id: 'UCT-SW-09',
      codigoQr: 'UCT-SW-09',
      nombre: 'Switch Cisco Rack Central',
      categoria: 'REDES',
      ubicacion: 'Edificio Ingeniería - Rack 1',
      estado: 'EN_REVISION',
      modelo: 'Catalyst 9200',
      numeroSerie: 'SN-CSC-009',
    },
  ];

  // Búsqueda sin tilde encuentra "Salón"
  assert.equal(filtrarActivosTrazabilidad(activos, { busqueda: 'salon' }).length, 1);
  // Búsqueda por código QR
  assert.equal(filtrarActivosTrazabilidad(activos, { busqueda: 'uct-sw-09' })[0].id, 'UCT-SW-09');
  // Búsqueda por número de serie
  assert.equal(filtrarActivosTrazabilidad(activos, { busqueda: 'sn-eps-001' })[0].id, 'UCT-PRJ-01');
  // Filtro combinado por estado
  assert.equal(
    filtrarActivosTrazabilidad(activos, { filtroEstado: 'EN_REVISION' })[0].id,
    'UCT-SW-09',
  );
  // Filtro por categoría
  assert.equal(
    filtrarActivosTrazabilidad(activos, { filtroCategoria: 'AUDIOVISUAL' })[0].id,
    'UCT-PRJ-01',
  );
});

test('Fix 2 (Trazabilidad): construirEventosDeIncidencia asigna nombres reales al reportante, técnico y ejecutor de resolución', () => {
  const mapaUsuarios = new Map([
    ['usr-rep-1', { nombre: 'Camila Muñoz', rol: 'REPORTANTE' }],
    ['usr-tec-2', { nombre: 'Diego Hernández', rol: 'TECNICO' }],
    ['usr-sup-3', { nombre: 'Andrea Soto', rol: 'SUPERVISOR' }],
  ]);

  const incidencia = {
    id_incidencia: '11111111-1111-4111-8111-111111111111',
    id_reportante: 'usr-rep-1',
    nombre_reportante: null, // Simula respuesta sin nombre embebido (resuelto vía mapaUsuarios)
    titulo: 'Proyector sin imagen HDMI',
    descripcion: 'No detecta señal al conectar laptop',
    estado: { id_estado: 3, nombre_estado: 'Resuelta' },
    fecha_creacion: '2026-11-28T15:00:00.000Z',
    id_usuario_ultimo_cambio: 'usr-sup-3',
    nombre_usuario_ultimo_cambio: null,
    fecha_ultimo_cambio: '2026-11-29T18:00:00.000Z',
    historial_asignaciones: [
      {
        id_orden: '22222222-2222-4222-8222-222222222222',
        id_tecnico: 'usr-tec-2',
        nombre_tecnico: null,
        diagnostico_tecnico: 'Se reemplazó cable HDMI defectuoso.',
        fecha_creacion: '2026-11-28T16:30:00.000Z',
        vigente: true,
      },
    ],
  };

  const eventos = construirEventosDeIncidencia(incidencia, mapaUsuarios);
  assert.equal(eventos.length, 3);

  const evFallo = eventos.find((e) => e.tipo === 'fallo');
  const evMant = eventos.find((e) => e.tipo === 'mantenimiento');
  const evRes = eventos.find((e) => e.tipo === 'resolucion');

  assert.equal(evFallo.responsable.nombre, 'Camila Muñoz');
  assert.equal(evFallo.responsable.avatar, 'CM');

  assert.equal(evMant.responsable.nombre, 'Diego Hernández');
  assert.equal(evMant.responsable.avatar, 'DH');

  assert.equal(evRes.responsable.nombre, 'Andrea Soto');
  assert.equal(evRes.responsable.avatar, 'AS');
});

test('Fix 2 (Trazabilidad): enriquecerResponsablesTrazabilidad reemplaza etiquetas genéricas "Usuario Reportante" y "Técnico Asignado"', async () => {
  const payload = {
    activo: { id: '33333333-3333-4333-8333-333333333333' },
    trazabilidad: [
      {
        id: 'INC-11111111',
        tipo: 'fallo',
        responsable: { nombre: 'Usuario Reportante', rol: 'Reportante', avatar: 'UR' },
        detalles: { id_incidencia: 'inc-1' },
      },
      {
        id: 'RES-11111111',
        tipo: 'resolucion',
        descripcion: 'Cerrada por Técnico Asignado',
        responsable: { nombre: 'Técnico Asignado', rol: 'Técnico', avatar: 'TA' },
        detalles: { id_incidencia: 'inc-1' },
      },
    ],
  };

  const incidencias = [
    {
      id_incidencia: 'inc-1',
      id_reportante: 'u1',
      id_tecnico: 'u2',
      id_usuario_ultimo_cambio: 'u2',
    },
  ];
  const mapaUsuarios = new Map([
    ['u1', { nombre: 'Sebastián Rivera', rol: 'REPORTANTE' }],
    ['u2', { nombre: 'Benjamín Soto', rol: 'TECNICO' }],
  ]);

  const enriquecido = await enriquecerResponsablesTrazabilidad(payload, incidencias, mapaUsuarios);
  assert.equal(enriquecido.trazabilidad[0].responsable.nombre, 'Sebastián Rivera');
  assert.equal(enriquecido.trazabilidad[0].responsable.avatar, 'SR');
  assert.equal(enriquecido.trazabilidad[1].responsable.nombre, 'Benjamín Soto');
  assert.equal(enriquecido.trazabilidad[1].responsable.avatar, 'BS');
  assert.equal(enriquecido.trazabilidad[1].descripcion, 'Cerrada por Benjamín Soto');
});
