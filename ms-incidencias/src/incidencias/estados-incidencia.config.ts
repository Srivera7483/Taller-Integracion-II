export const ESTADOS_INCIDENCIA_ID = {
  PENDIENTE_REVISION: 1,
  CLASIFICADA: 2,
  ASIGNADA: 3,
  EN_DIAGNOSTICO: 4,
  EN_REPARACION: 5,
  RESUELTA: 6,
  VERIFICADA: 7,
  CERRADA: 8,
} as const;

export interface EstadoIncidenciaCatalogoItem {
  id_estado: number;
  nombre_estado: string;
  es_final: boolean;
  orden: number;
}

export type RutaTransicionEstado = 'clasificacion' | 'orden_trabajo' | 'estado';

export interface TransicionEstadoDefinicion {
  id_estado_origen: number;
  id_estado_destino: number;
  roles_permitidos: string[];
  permisos_requeridos: string[];
  requiere_comentario: boolean;
  via: RutaTransicionEstado;
}

export const CATALOGO_ESTADOS_INCIDENCIA: readonly EstadoIncidenciaCatalogoItem[] =
  [
    {
      id_estado: ESTADOS_INCIDENCIA_ID.PENDIENTE_REVISION,
      nombre_estado: 'Pendiente de revisión',
      es_final: false,
      orden: 1,
    },
    {
      id_estado: ESTADOS_INCIDENCIA_ID.CLASIFICADA,
      nombre_estado: 'Clasificada',
      es_final: false,
      orden: 2,
    },
    {
      id_estado: ESTADOS_INCIDENCIA_ID.ASIGNADA,
      nombre_estado: 'Asignada',
      es_final: false,
      orden: 3,
    },
    {
      id_estado: ESTADOS_INCIDENCIA_ID.EN_DIAGNOSTICO,
      nombre_estado: 'En diagnóstico',
      es_final: false,
      orden: 4,
    },
    {
      id_estado: ESTADOS_INCIDENCIA_ID.EN_REPARACION,
      nombre_estado: 'En reparación',
      es_final: false,
      orden: 5,
    },
    {
      id_estado: ESTADOS_INCIDENCIA_ID.RESUELTA,
      nombre_estado: 'Resuelta',
      es_final: false,
      orden: 6,
    },
    {
      id_estado: ESTADOS_INCIDENCIA_ID.VERIFICADA,
      nombre_estado: 'Verificada',
      es_final: false,
      orden: 7,
    },
    {
      id_estado: ESTADOS_INCIDENCIA_ID.CERRADA,
      nombre_estado: 'Cerrada',
      es_final: true,
      orden: 8,
    },
  ];

export const IDS_ESTADOS_OFICIALES: readonly number[] =
  CATALOGO_ESTADOS_INCIDENCIA.map((estado) => estado.id_estado);

export const ESTADOS_PROHIBIDOS_EN_PATCH_ESTADO: readonly number[] = [
  ESTADOS_INCIDENCIA_ID.CLASIFICADA,
  ESTADOS_INCIDENCIA_ID.ASIGNADA,
];

export const TRANSICIONES_ESTADOS_INCIDENCIA: readonly TransicionEstadoDefinicion[] =
  [
    {
      id_estado_origen: ESTADOS_INCIDENCIA_ID.PENDIENTE_REVISION,
      id_estado_destino: ESTADOS_INCIDENCIA_ID.CLASIFICADA,
      roles_permitidos: ['SUPERVISOR'],
      permisos_requeridos: ['incidencias:clasificar_prioridad'],
      requiere_comentario: false,
      via: 'clasificacion',
    },
    {
      id_estado_origen: ESTADOS_INCIDENCIA_ID.PENDIENTE_REVISION,
      id_estado_destino: ESTADOS_INCIDENCIA_ID.ASIGNADA,
      roles_permitidos: ['SUPERVISOR'],
      permisos_requeridos: ['ordenes:asignar'],
      requiere_comentario: false,
      via: 'orden_trabajo',
    },
    {
      id_estado_origen: ESTADOS_INCIDENCIA_ID.CLASIFICADA,
      id_estado_destino: ESTADOS_INCIDENCIA_ID.ASIGNADA,
      roles_permitidos: ['SUPERVISOR'],
      permisos_requeridos: ['ordenes:asignar'],
      requiere_comentario: false,
      via: 'orden_trabajo',
    },
    {
      id_estado_origen: ESTADOS_INCIDENCIA_ID.PENDIENTE_REVISION,
      id_estado_destino: ESTADOS_INCIDENCIA_ID.CERRADA,
      roles_permitidos: ['SUPERVISOR'],
      permisos_requeridos: ['incidencias:cerrar'],
      requiere_comentario: true,
      via: 'estado',
    },
    {
      id_estado_origen: ESTADOS_INCIDENCIA_ID.ASIGNADA,
      id_estado_destino: ESTADOS_INCIDENCIA_ID.EN_DIAGNOSTICO,
      roles_permitidos: ['TECNICO'],
      permisos_requeridos: ['ordenes:diagnosticar'],
      requiere_comentario: false,
      via: 'estado',
    },
    {
      id_estado_origen: ESTADOS_INCIDENCIA_ID.EN_DIAGNOSTICO,
      id_estado_destino: ESTADOS_INCIDENCIA_ID.EN_REPARACION,
      roles_permitidos: ['TECNICO'],
      permisos_requeridos: ['incidencias:resolver'],
      requiere_comentario: false,
      via: 'estado',
    },
    {
      id_estado_origen: ESTADOS_INCIDENCIA_ID.EN_REPARACION,
      id_estado_destino: ESTADOS_INCIDENCIA_ID.RESUELTA,
      roles_permitidos: ['TECNICO'],
      permisos_requeridos: ['incidencias:resolver'],
      requiere_comentario: true,
      via: 'estado',
    },
    {
      id_estado_origen: ESTADOS_INCIDENCIA_ID.RESUELTA,
      id_estado_destino: ESTADOS_INCIDENCIA_ID.VERIFICADA,
      roles_permitidos: ['SUPERVISOR'],
      permisos_requeridos: ['incidencias:verificar'],
      requiere_comentario: false,
      via: 'estado',
    },
    {
      id_estado_origen: ESTADOS_INCIDENCIA_ID.RESUELTA,
      id_estado_destino: ESTADOS_INCIDENCIA_ID.EN_REPARACION,
      roles_permitidos: ['SUPERVISOR'],
      permisos_requeridos: ['incidencias:verificar'],
      requiere_comentario: true,
      via: 'estado',
    },
    {
      id_estado_origen: ESTADOS_INCIDENCIA_ID.VERIFICADA,
      id_estado_destino: ESTADOS_INCIDENCIA_ID.CERRADA,
      roles_permitidos: ['SUPERVISOR'],
      permisos_requeridos: ['incidencias:cerrar'],
      requiere_comentario: false,
      via: 'estado',
    },
  ];

export const PERMISOS_CAMBIO_ESTADO_PATCH: readonly string[] = [
  'ordenes:diagnosticar',
  'incidencias:resolver',
  'incidencias:verificar',
  'incidencias:cerrar',
];

const CATALOGO_POR_ID = new Map<number, EstadoIncidenciaCatalogoItem>(
  CATALOGO_ESTADOS_INCIDENCIA.map((estado) => [estado.id_estado, estado]),
);

export const normalizarNombreEstado = (nombre?: string | null): string =>
  (nombre ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

export const enriquecerEstadoApi = (
  estado?: { id_estado: number; nombre_estado: string } | null,
): EstadoIncidenciaCatalogoItem | null => {
  if (!estado) {
    return null;
  }

  const metadatos = CATALOGO_POR_ID.get(estado.id_estado);
  return {
    id_estado: estado.id_estado,
    nombre_estado: estado.nombre_estado,
    es_final: metadatos
      ? metadatos.es_final
      : estado.id_estado === ESTADOS_INCIDENCIA_ID.CERRADA,
    orden: metadatos ? metadatos.orden : estado.id_estado,
  };
};

export const obtenerTransicionesApi = () =>
  TRANSICIONES_ESTADOS_INCIDENCIA.map((transicion) => ({
    id_estado_origen: transicion.id_estado_origen,
    id_estado_destino: transicion.id_estado_destino,
    roles_permitidos: [...transicion.roles_permitidos],
    permisos_requeridos: [...transicion.permisos_requeridos],
    requiere_comentario: transicion.requiere_comentario,
  }));

export const buscarTransicionEstado = (
  idEstadoOrigen: number,
  idEstadoDestino: number,
): TransicionEstadoDefinicion | null =>
  TRANSICIONES_ESTADOS_INCIDENCIA.find(
    (transicion) =>
      transicion.id_estado_origen === idEstadoOrigen &&
      transicion.id_estado_destino === idEstadoDestino,
  ) ?? null;

export const esEstadoTerminalIncidencia = (
  idEstado?: number | null,
  nombreEstado?: string | null,
): boolean => {
  if (idEstado === ESTADOS_INCIDENCIA_ID.CERRADA) {
    return true;
  }
  const nombreNormalizado = normalizarNombreEstado(nombreEstado);
  return nombreNormalizado === 'cerrada';
};

export const esEstadoSinAsignacionPermitida = (
  idEstado?: number | null,
  nombreEstado?: string | null,
): boolean => {
  if (
    idEstado === ESTADOS_INCIDENCIA_ID.RESUELTA ||
    idEstado === ESTADOS_INCIDENCIA_ID.VERIFICADA ||
    idEstado === ESTADOS_INCIDENCIA_ID.CERRADA
  ) {
    return true;
  }
  const nombreNormalizado = normalizarNombreEstado(nombreEstado);
  return ['resuelta', 'verificada', 'cerrada', 'rechazada', 'completada'].includes(
    nombreNormalizado,
  );
};

export const esEstadoSuspendidoPrioridadDinamica = (
  idEstado?: number | null,
  nombreEstado?: string | null,
): boolean => {
  if (
    idEstado === ESTADOS_INCIDENCIA_ID.RESUELTA ||
    idEstado === ESTADOS_INCIDENCIA_ID.VERIFICADA ||
    idEstado === ESTADOS_INCIDENCIA_ID.CERRADA
  ) {
    return true;
  }
  const nombreNormalizado = normalizarNombreEstado(nombreEstado);
  return ['resuelta', 'verificada', 'cerrada', 'rechazada', 'completada'].includes(
    nombreNormalizado,
  );
};
