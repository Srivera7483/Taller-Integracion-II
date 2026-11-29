import api from './api';

const REGEX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function obtenerIniciales(nombre) {
  return (
    String(nombre || '')
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((parte) => parte[0].toUpperCase())
      .join('') || 'USR'
  );
}

/**
 * Resuelve los nombres reales del Reportante y del Técnico Asignado en los eventos
 * cuando el endpoint de trazabilidad devuelve etiquetas genéricas ("Usuario Reportante" / "Técnico Asignado").
 */
async function enriquecerResponsablesTrazabilidad(payload, listaIncidenciasPrevia = null) {
  const eventos = payload?.trazabilidad;
  if (!Array.isArray(eventos) || eventos.length === 0) return payload;

  const nombresGenericos = new Set(['Usuario Reportante', 'Técnico Asignado', '']);
  const necesitaEnriquecer = eventos.some(
    (ev) =>
      ev?.detalles?.id_incidencia &&
      nombresGenericos.has(String(ev?.responsable?.nombre || '').trim()),
  );
  if (!necesitaEnriquecer) return payload;

  try {
    const idActivoRef = payload?.activo?.id || payload?.activo?.id_activo || '';
    const [listaInc, resUsr] = await Promise.all([
      Array.isArray(listaIncidenciasPrevia)
        ? Promise.resolve(listaIncidenciasPrevia)
        : api
            .get('/incidencias', {
              params: {
                ...(REGEX_UUID.test(idActivoRef) ? { id_activo: idActivoRef } : {}),
                limite: 50,
              },
              skipGlobalErrorHandler: true,
            })
            .then((r) => {
              const cuerpo = r?.data;
              return cuerpo?.datos || cuerpo?.data || (Array.isArray(cuerpo) ? cuerpo : []);
            })
            .catch(() => []),
      api
        .get('/usuarios', {
          params: { limite: 100, limit: 100 },
          skipGlobalErrorHandler: true,
        })
        .then((r) => r?.data)
        .catch(() => null),
    ]);

    const listaUsr =
      resUsr?.datos || resUsr?.usuarios || resUsr?.data || (Array.isArray(resUsr) ? resUsr : []);

    const mapaUsuarios = new Map();
    if (Array.isArray(listaUsr)) {
      for (const u of listaUsr) {
        const idU = String(u?.id_usuario || u?.id || '').trim();
        if (!idU) continue;
        const nombreCompleto = `${u?.nombre || ''} ${u?.apellido || ''}`.trim();
        const etiqueta = nombreCompleto || u?.correo || u?.email || '';
        if (etiqueta) mapaUsuarios.set(idU, etiqueta);
      }
    }

    const mapaPorIncidencia = new Map();
    if (Array.isArray(listaInc)) {
      for (const inc of listaInc) {
        const idInc = String(inc?.id_incidencia || inc?.id || '').trim();
        if (!idInc) continue;

        const idRep = String(
          inc?.id_reportante || inc?.reportante?.id_usuario || inc?.reportante?.id || '',
        ).trim();
        const nombreRep =
          inc?.nombre_reportante ||
          (inc?.reportante
            ? `${inc.reportante.nombre || ''} ${inc.reportante.apellido || ''}`.trim()
            : '') ||
          (idRep ? mapaUsuarios.get(idRep) : '') ||
          '';

        const orden =
          inc?.orden_trabajo ||
          (Array.isArray(inc?.ordenes_trabajo) ? inc.ordenes_trabajo[0] : null);
        const idTec = String(
          orden?.id_tecnico ||
            orden?.tecnico_id ||
            inc?.id_tecnico ||
            inc?.id_tecnico_asignado ||
            '',
        ).trim();
        const nombreTec =
          orden?.nombre_tecnico ||
          inc?.nombre_tecnico ||
          (idTec ? mapaUsuarios.get(idTec) : '') ||
          '';

        mapaPorIncidencia.set(idInc, { nombreRep, nombreTec });
      }
    }

    if (mapaPorIncidencia.size === 0) return payload;

    const trazabilidadEnriquecida = eventos.map((ev) => {
      const idInc = String(ev?.detalles?.id_incidencia || '').trim();
      const info = idInc ? mapaPorIncidencia.get(idInc) : null;
      if (!info) return ev;

      const nombreActual = String(ev?.responsable?.nombre || '').trim();
      if (
        (ev.tipo === 'fallo' || nombreActual === 'Usuario Reportante') &&
        info.nombreRep &&
        nombresGenericos.has(nombreActual)
      ) {
        return {
          ...ev,
          responsable: {
            ...(ev.responsable || { rol: 'Reportante' }),
            nombre: info.nombreRep,
            avatar: obtenerIniciales(info.nombreRep),
          },
        };
      }

      if (
        (ev.tipo === 'mantenimiento' ||
          ev.tipo === 'resolucion' ||
          nombreActual === 'Técnico Asignado') &&
        info.nombreTec &&
        nombresGenericos.has(nombreActual)
      ) {
        const descActual = String(ev.descripcion || '');
        const descActualizada = descActual.includes('Técnico Asignado')
          ? descActual.replace('Técnico Asignado', info.nombreTec)
          : descActual;
        return {
          ...ev,
          descripcion: descActualizada,
          responsable: {
            ...(ev.responsable || { rol: 'Técnico' }),
            nombre: info.nombreTec,
            avatar: obtenerIniciales(info.nombreTec),
          },
        };
      }

      return ev;
    });

    return { ...payload, trazabilidad: trazabilidadEnriquecida };
  } catch {
    return payload;
  }
}

/**
 * Traduce errores HTTP o de red provenientes de api.js a mensajes claros
 * alineados con el esquema Error de openapi.yaml.
 */
export const extraerMensajeErrorTrazabilidad = (error) => {
  const status = error?.response?.status ?? 0;
  const cuerpo = error?.response?.data;
  const mensajeBackend = Array.isArray(cuerpo?.message)
    ? cuerpo.message.join('; ')
    : cuerpo?.mensaje || cuerpo?.message || '';

  if (status === 401) {
    return mensajeBackend || 'Tu sesión expiró. Vuelve a iniciar sesión para consultar la trazabilidad.';
  }
  if (status === 403) {
    return mensajeBackend || 'No cuentas con permisos para consultar la trazabilidad de este activo.';
  }
  if (status === 404) {
    return mensajeBackend || 'No se encontró el activo solicitado en el inventario institucional.';
  }
  if (status === 429) {
    return mensajeBackend || 'Demasiadas solicitudes. Intenta nuevamente en unos segundos.';
  }
  if (status === 502 || status === 503 || status === 504) {
    return (
      mensajeBackend ||
      'El servicio de trazabilidad no está disponible temporalmente. Intenta nuevamente.'
    );
  }
  if (!error?.response) {
    return 'No fue posible conectar con el servidor. Verifica tu conexión de red e intenta nuevamente.';
  }
  return mensajeBackend || 'No fue posible cargar el historial de trazabilidad del activo.';
};

const construirEventoIncidencia = (incidencia) => {
  const idIncidencia = String(incidencia.id_incidencia || incidencia.id || '');
  if (!idIncidencia) return null;

  const estadoIncidencia =
    (typeof incidencia.estado === 'object'
      ? incidencia.estado?.nombre_estado
      : incidencia.estado) || 'Reportada';
  const nombreReportante = incidencia.nombre_reportante || 'Usuario Reportante';
  const inicialesReportante =
    nombreReportante
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((parte) => parte[0].toUpperCase())
      .join('') || 'REP';

  return {
    id: `INC-${idIncidencia.substring(0, 8)}`,
    fecha: incidencia.fecha_creacion
      ? new Date(incidencia.fecha_creacion).toISOString()
      : new Date().toISOString(),
    tipo: 'fallo',
    tipoLabel: 'Avería / Incidencia Reportada',
    titulo: `Incidencia Registrada: ${incidencia.titulo || 'Reporte de falla'}`,
    descripcion: incidencia.descripcion || 'Falla reportada sobre el activo.',
    estadoAnterior: 'OPERATIVO',
    estadoNuevo: 'EN_REVISION',
    responsable: {
      nombre: nombreReportante,
      rol: 'Reportante',
      avatar: inicialesReportante,
    },
    detalles: {
      id_incidencia: idIncidencia,
      prioridad: incidencia.prioridad || 'media',
      estado_incidencia: estadoIncidencia,
      fecha_creacion: incidencia.fecha_creacion,
    },
  };
};

/**
 * Obtiene el catálogo real de activos desde GET /api/v1/activos vía api.js
 * (con soporte automático de JWT, refresh 401, Kill Switch 503 y respaldo IndexedDB offline).
 */
export async function obtenerActivosParaTrazabilidad({ limit = 50 } = {}) {
  try {
    const respuesta = await api.get('/activos', {
      params: { limit },
      skipGlobalErrorHandler: true,
    });
    const listaCruda =
      respuesta.data?.datos ||
      respuesta.data?.data ||
      (Array.isArray(respuesta.data) ? respuesta.data : []);

    const activosNormalizados = Array.isArray(listaCruda)
      ? listaCruda
          .map((activo) => ({
            id: activo.codigoQr || activo.codigo_qr || activo.id || activo.id_activo || '',
            uuid: activo.id || activo.id_activo || null,
            nombre: activo.nombre || 'Activo sin nombre',
          }))
          .filter((activo) => Boolean(activo.id))
      : [];

    return {
      ok: true,
      status: respuesta.status || 200,
      datos: activosNormalizados,
      desdeCacheOffline: Boolean(respuesta.fromOfflineCache),
    };
  } catch (error) {
    return {
      ok: false,
      status: error?.response?.status ?? 0,
      mensaje: extraerMensajeErrorTrazabilidad(error),
      datos: [],
    };
  }
}

/**
 * Consulta GET /api/v1/activos/{id_activo}/trazabilidad a través de api.js y compone
 * el historial de fallas desde GET /api/v1/incidencias?id_activo=<uuid> (TAL-199),
 * propagando errores reales sin devolver mocks ficticios ante caídas del backend.
 */
export async function obtenerTrazabilidadActivoApi(
  idActivo,
  { page = 1, limit = 10, tipoFiltro = 'todos' } = {},
) {
  const activoNormalizado = String(idActivo || '').trim();
  if (!activoNormalizado) {
    return {
      ok: false,
      status: 400,
      mensaje: 'Selecciona un activo válido para consultar su historial de trazabilidad.',
      data: null,
    };
  }

  const parametrosConsulta = { page, limit };
  if (tipoFiltro && tipoFiltro !== 'todos') {
    parametrosConsulta.tipoFiltro = tipoFiltro;
  }

  let respuestaTrazabilidad;
  try {
    respuestaTrazabilidad = await api.get(
      `/activos/${encodeURIComponent(activoNormalizado)}/trazabilidad`,
      {
        params: parametrosConsulta,
        skipGlobalErrorHandler: true,
      },
    );
  } catch (error) {
    return {
      ok: false,
      status: error?.response?.status ?? 0,
      mensaje: extraerMensajeErrorTrazabilidad(error),
      data: null,
    };
  }

  const payloadBase = respuestaTrazabilidad?.data || {};
  const eventosCombinados = Array.isArray(payloadBase.trazabilidad)
    ? [...payloadBase.trazabilidad]
    : [];
  const payload = {
    ...payloadBase,
    trazabilidad: eventosCombinados,
  };

  const uuidActivo = payload?.activo?.id || payload?.activo?.id_activo || '';
  let listaIncidenciasObtenidas = null;
  if (REGEX_UUID.test(uuidActivo)) {
    try {
      const respuestaIncidencias = await api.get('/incidencias', {
        params: { id_activo: uuidActivo, limite: 50 },
        skipGlobalErrorHandler: true,
      });
      const cuerpoIncidencias = respuestaIncidencias?.data;
      const listaIncidencias =
        cuerpoIncidencias?.datos ||
        cuerpoIncidencias?.data ||
        (Array.isArray(cuerpoIncidencias) ? cuerpoIncidencias : []);
      listaIncidenciasObtenidas = Array.isArray(listaIncidencias) ? listaIncidencias : [];

      if (listaIncidenciasObtenidas.length > 0) {
        const eventosExistentes = new Set(payload.trazabilidad.map((evento) => evento.id));
        let fallosAgregados = 0;

        for (const incidencia of listaIncidenciasObtenidas) {
          const eventoIncidencia = construirEventoIncidencia(incidencia);
          if (!eventoIncidencia || eventosExistentes.has(eventoIncidencia.id)) continue;

          fallosAgregados += 1;
          if (!tipoFiltro || tipoFiltro === 'todos' || tipoFiltro === 'fallo') {
            payload.trazabilidad.push(eventoIncidencia);
            eventosExistentes.add(eventoIncidencia.id);
          }
        }

        if (fallosAgregados > 0) {
          payload.trazabilidad.sort(
            (eventoA, eventoB) => new Date(eventoB.fecha) - new Date(eventoA.fecha),
          );
          if (payload.resumenEstadistico) {
            payload.resumenEstadistico = {
              ...payload.resumenEstadistico,
              totalFallos: (payload.resumenEstadistico.totalFallos || 0) + fallosAgregados,
              totalHitos: (payload.resumenEstadistico.totalHitos || 0) + fallosAgregados,
            };
          }
        }
      }
    } catch (errorIncidencias) {
      const estadoIncidencias = errorIncidencias?.response?.status ?? 0;
      if (!estadoIncidencias || estadoIncidencias >= 500 || estadoIncidencias === 429) {
        payload.degradado = true;
        payload.advertencia =
          'El servicio de incidencias no está disponible temporalmente; se muestran únicamente los eventos propios del activo.';
      }
    }
  }

  const payloadEnriquecido = await enriquecerResponsablesTrazabilidad(
    payload,
    listaIncidenciasObtenidas,
  );

  return {
    ok: true,
    status: respuestaTrazabilidad.status || 200,
    data: payloadEnriquecido,
    origen: respuestaTrazabilidad.fromOfflineCache ? 'offline_cache' : 'api',
  };
}
