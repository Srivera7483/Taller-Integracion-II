export const ESTADOS_INCIDENCIA_ID = Object.freeze({
  PENDIENTE_REVISION: 1,
  CLASIFICADA: 2,
  ASIGNADA: 3,
  EN_DIAGNOSTICO: 4,
  EN_REPARACION: 5,
  RESUELTA: 6,
  VERIFICADA: 7,
  CERRADA: 8,
});

export const CATALOGO_ESTADOS_INCIDENCIA = Object.freeze([
  {
    id_estado: ESTADOS_INCIDENCIA_ID.PENDIENTE_REVISION,
    nombre_estado: 'Pendiente de revisión',
    orden: 1,
    es_final: false,
    grupo: 'pendiente',
  },
  {
    id_estado: ESTADOS_INCIDENCIA_ID.CLASIFICADA,
    nombre_estado: 'Clasificada',
    orden: 2,
    es_final: false,
    grupo: 'pendiente',
  },
  {
    id_estado: ESTADOS_INCIDENCIA_ID.ASIGNADA,
    nombre_estado: 'Asignada',
    orden: 3,
    es_final: false,
    grupo: 'en_proceso',
  },
  {
    id_estado: ESTADOS_INCIDENCIA_ID.EN_DIAGNOSTICO,
    nombre_estado: 'En diagnóstico',
    orden: 4,
    es_final: false,
    grupo: 'en_proceso',
  },
  {
    id_estado: ESTADOS_INCIDENCIA_ID.EN_REPARACION,
    nombre_estado: 'En reparación',
    orden: 5,
    es_final: false,
    grupo: 'en_proceso',
  },
  {
    id_estado: ESTADOS_INCIDENCIA_ID.RESUELTA,
    nombre_estado: 'Resuelta',
    orden: 6,
    es_final: false,
    grupo: 'resuelta',
  },
  {
    id_estado: ESTADOS_INCIDENCIA_ID.VERIFICADA,
    nombre_estado: 'Verificada',
    orden: 7,
    es_final: false,
    grupo: 'resuelta',
  },
  {
    id_estado: ESTADOS_INCIDENCIA_ID.CERRADA,
    nombre_estado: 'Cerrada',
    orden: 8,
    es_final: true,
    grupo: 'resuelta',
  },
]);

export const TRANSICIONES_ESTADOS_RESPALDO = Object.freeze([
  {
    id_estado_origen: 1,
    id_estado_destino: 2,
    roles_permitidos: ['SUPERVISOR'],
    permisos_requeridos: ['incidencias:clasificar_prioridad'],
    requiere_comentario: false,
  },
  {
    id_estado_origen: 1,
    id_estado_destino: 3,
    roles_permitidos: ['SUPERVISOR'],
    permisos_requeridos: ['ordenes:asignar'],
    requiere_comentario: false,
  },
  {
    id_estado_origen: 2,
    id_estado_destino: 3,
    roles_permitidos: ['SUPERVISOR'],
    permisos_requeridos: ['ordenes:asignar'],
    requiere_comentario: false,
  },
  {
    id_estado_origen: 1,
    id_estado_destino: 8,
    roles_permitidos: ['SUPERVISOR'],
    permisos_requeridos: ['incidencias:cerrar'],
    requiere_comentario: true,
  },
  {
    id_estado_origen: 3,
    id_estado_destino: 4,
    roles_permitidos: ['TECNICO'],
    permisos_requeridos: ['ordenes:diagnosticar'],
    requiere_comentario: false,
  },
  {
    id_estado_origen: 4,
    id_estado_destino: 5,
    roles_permitidos: ['TECNICO'],
    permisos_requeridos: ['incidencias:resolver'],
    requiere_comentario: false,
  },
  {
    id_estado_origen: 5,
    id_estado_destino: 6,
    roles_permitidos: ['TECNICO'],
    permisos_requeridos: ['incidencias:resolver'],
    requiere_comentario: true,
  },
  {
    id_estado_origen: 6,
    id_estado_destino: 7,
    roles_permitidos: ['SUPERVISOR'],
    permisos_requeridos: ['incidencias:verificar'],
    requiere_comentario: false,
  },
  {
    id_estado_origen: 6,
    id_estado_destino: 5,
    roles_permitidos: ['SUPERVISOR'],
    permisos_requeridos: ['incidencias:verificar'],
    requiere_comentario: true,
  },
  {
    id_estado_origen: 7,
    id_estado_destino: 8,
    roles_permitidos: ['SUPERVISOR'],
    permisos_requeridos: ['incidencias:cerrar'],
    requiere_comentario: false,
  },
]);

export const normalizarTextoEstado = (valor = '') =>
  String(valor || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

export const obtenerEstadoCatalogoPorId = (idEstado) => {
  const idNumerico = Number(idEstado);
  if (!Number.isInteger(idNumerico)) return null;
  return (
    CATALOGO_ESTADOS_INCIDENCIA.find(
      (estado) => estado.id_estado === idNumerico,
    ) || null
  );
};

export const obtenerIdEstadoIncidencia = (estado) => {
  if (typeof estado === 'number' && Number.isInteger(estado)) {
    return estado;
  }
  if (estado && typeof estado === 'object') {
    const idObjeto = Number(estado.id_estado ?? estado.id);
    if (Number.isInteger(idObjeto) && idObjeto >= 1 && idObjeto <= 8) {
      return idObjeto;
    }
  }

  const texto =
    typeof estado === 'object' && estado !== null
      ? estado.nombre_estado || estado.nombre || estado.estado || ''
      : String(estado || '');
  const normalizado = normalizarTextoEstado(texto);

  if (
    normalizado === 'pendiente de revision' ||
    normalizado === 'reportada' ||
    normalizado === 'pendiente'
  ) {
    return ESTADOS_INCIDENCIA_ID.PENDIENTE_REVISION;
  }
  if (normalizado === 'clasificada') {
    return ESTADOS_INCIDENCIA_ID.CLASIFICADA;
  }
  if (normalizado === 'asignada') {
    return ESTADOS_INCIDENCIA_ID.ASIGNADA;
  }
  if (normalizado === 'en diagnostico') {
    return ESTADOS_INCIDENCIA_ID.EN_DIAGNOSTICO;
  }
  if (
    normalizado === 'en reparacion' ||
    normalizado === 'en progreso' ||
    normalizado === 'en proceso'
  ) {
    return ESTADOS_INCIDENCIA_ID.EN_REPARACION;
  }
  if (normalizado === 'resuelta' || normalizado === 'completada') {
    return ESTADOS_INCIDENCIA_ID.RESUELTA;
  }
  if (normalizado === 'verificada') {
    return ESTADOS_INCIDENCIA_ID.VERIFICADA;
  }
  if (
    normalizado === 'cerrada' ||
    normalizado === 'rechazada' ||
    normalizado === 'rechazado'
  ) {
    return ESTADOS_INCIDENCIA_ID.CERRADA;
  }

  return ESTADOS_INCIDENCIA_ID.PENDIENTE_REVISION;
};

export const obtenerNombreEstadoCanonico = (estado) => {
  if (!estado && estado !== 0) return 'Pendiente de revisión';

  const catalogoDirecto = obtenerEstadoCatalogoPorId(estado);
  if (catalogoDirecto) {
    return catalogoDirecto.nombre_estado;
  }


  if (estado && typeof estado === 'object') {
    const idObjeto = Number(estado.id_estado ?? estado.id);
    const catalogoPorId = obtenerEstadoCatalogoPorId(idObjeto);
    if (catalogoPorId) {
      return catalogoPorId.nombre_estado;
    }
  }

  const textoCrudo =
    typeof estado === 'object' && estado !== null
      ? estado.nombre_estado || estado.nombre || estado.estado || ''
      : String(estado);
  const normalizado = normalizarTextoEstado(textoCrudo);

  if (
    normalizado === 'pendiente de revision' ||
    normalizado === 'reportada' ||
    normalizado === 'pendiente'
  ) {
    return 'Pendiente de revisión';
  }
  if (normalizado === 'clasificada') return 'Clasificada';
  if (normalizado === 'asignada') return 'Asignada';
  if (normalizado === 'en diagnostico') return 'En diagnóstico';
  if (
    normalizado === 'en reparacion' ||
    normalizado === 'en progreso' ||
    normalizado === 'en proceso'
  ) {
    return 'En reparación';
  }
  if (normalizado === 'resuelta' || normalizado === 'completada') {
    return 'Resuelta';
  }
  if (normalizado === 'verificada') return 'Verificada';
  if (
    normalizado === 'cerrada' ||
    normalizado === 'rechazada' ||
    normalizado === 'rechazado'
  ) {
    return 'Cerrada';
  }

  return textoCrudo || 'Pendiente de revisión';
};

export const esEstadoTerminal = (estado) =>
  obtenerIdEstadoIncidencia(estado) === ESTADOS_INCIDENCIA_ID.CERRADA;

export const esEstadoPendiente = (estado) => {
  const id = obtenerIdEstadoIncidencia(estado);
  return (
    id === ESTADOS_INCIDENCIA_ID.PENDIENTE_REVISION ||
    id === ESTADOS_INCIDENCIA_ID.CLASIFICADA
  );
};

export const esEstadoEnProceso = (estado) => {
  const id = obtenerIdEstadoIncidencia(estado);
  return (
    id === ESTADOS_INCIDENCIA_ID.ASIGNADA ||
    id === ESTADOS_INCIDENCIA_ID.EN_DIAGNOSTICO ||
    id === ESTADOS_INCIDENCIA_ID.EN_REPARACION
  );
};

export const esEstadoResueltoOCerrado = (estado) => {
  const id = obtenerIdEstadoIncidencia(estado);
  return (
    id === ESTADOS_INCIDENCIA_ID.RESUELTA ||
    id === ESTADOS_INCIDENCIA_ID.VERIFICADA ||
    id === ESTADOS_INCIDENCIA_ID.CERRADA
  );
};

export const obtenerMetadatosAccionTransicion = (
  idEstadoOrigen,
  idEstadoDestino,
) => {
  const clave = `${Number(idEstadoOrigen)}->${Number(idEstadoDestino)}`;
  const catalogoAcciones = {
    '1->8': {
      etiqueta: 'Cerrar / Desestimar',
      descripcion: 'Cierra la incidencia sin intervención técnica (requiere motivo).',
      variante: 'danger',
    },
    '3->4': {
      etiqueta: 'Iniciar Diagnóstico',
      descripcion: 'Pasa la incidencia a estado En diagnóstico.',
      variante: 'primary',
    },
    '4->5': {
      etiqueta: 'Iniciar Reparación',
      descripcion: 'Pasa la incidencia a estado En reparación.',
      variante: 'primary',
    },
    '5->6': {
      etiqueta: 'Marcar como Resuelta',
      descripcion: 'Registra la resolución técnica y notifica a supervisión (requiere comentario).',
      variante: 'success',
    },
    '6->7': {
      etiqueta: 'Verificar Solución',
      descripcion: 'Aprueba la resolución técnica registrada.',
      variante: 'success',
    },
    '6->5': {
      etiqueta: 'Devolver a Reparación',
      descripcion: 'Rechaza la solución y devuelve la incidencia al técnico (requiere motivo).',
      variante: 'warning',
    },
    '7->8': {
      etiqueta: 'Cerrar Incidencia',
      descripcion: 'Finaliza la incidencia de forma definitiva e inmutable.',
      variante: 'neutral',
    },
  };

  return (
    catalogoAcciones[clave] || {
      etiqueta: `Pasar a ${obtenerEstadoCatalogoPorId(idEstadoDestino)?.nombre_estado || `Estado ${idEstadoDestino}`}`,
      descripcion: '',
      variante: 'primary',
    }
  );
};
