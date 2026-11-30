import api from './api.js';
import { getUsuarioActual } from './authService.js';

const REGEX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const NOMBRES_GENERICOS = new Set([
  '',
  'usuario reportante',
  'tecnico asignado',
  'técnico asignado',
  'usuario',
  'sin asignar',
]);

function esNombreGenericoOUuid(valor) {
  const texto = String(valor || '').trim();
  if (!texto) return true;
  if (REGEX_UUID.test(texto)) return true;
  return NOMBRES_GENERICOS.has(texto.toLowerCase());
}

export function obtenerIniciales(nombre) {
  return (
    String(nombre || '')
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((parte) => parte[0].toUpperCase())
      .join('') || 'USR'
  );
}

function normalizarNombreDesdeObjetoUsuario(usuario) {
  if (!usuario || typeof usuario !== 'object') return '';
  const nombreCompleto = `${usuario.nombre || ''} ${usuario.apellido || ''}`.trim();
  if (nombreCompleto && !esNombreGenericoOUuid(nombreCompleto)) return nombreCompleto;
  const correo = String(usuario.correo || usuario.email || '').trim();
  return correo || '';
}

function resolverNombreReal({ nombreDirecto, objetoUsuario, idUsuario, mapaUsuarios, rolFallback }) {
  const directo = String(nombreDirecto || '').trim();
  if (!esNombreGenericoOUuid(directo)) {
    return directo;
  }

  const desdeObjeto = normalizarNombreDesdeObjetoUsuario(objetoUsuario);
  if (desdeObjeto) {
    return desdeObjeto;
  }

  const idLimpio = String(idUsuario || '').trim();
  if (idLimpio && mapaUsuarios instanceof Map) {
    const encontrado = mapaUsuarios.get(idLimpio);
    if (typeof encontrado === 'string' && encontrado.trim()) {
      return encontrado.trim();
    }
    if (encontrado && typeof encontrado === 'object' && encontrado.nombre) {
      return encontrado.nombre;
    }
  }

  if (idLimpio.toLowerCase() === '00000000-0000-4000-8000-000000000001') {
    return 'Sistema (Mantenimiento Preventivo)';
  }

  if (idLimpio) {
    return `${rolFallback} (#${idLimpio.substring(0, 8)})`;
  }
  return rolFallback;
}

function poblarMapaUsuarios(mapa, lista) {
  if (!Array.isArray(lista)) return;
  for (const u of lista) {
    const idU = String(u?.id_usuario || u?.id || u?.userId || '').trim();
    if (!idU) continue;
    const etiqueta = normalizarNombreDesdeObjetoUsuario(u);
    if (etiqueta) {
      mapa.set(idU, {
        nombre: etiqueta,
        rol: u?.rol?.nombre_rol || u?.rol || null,
      });
    }
  }
}

/**
 * Obtiene un mapa id_usuario -> { nombre, rol } accesible para todos los roles autenticados:
 * 1) Incluye al usuario de la sesión actual (inmediato y resiliente offline).
 * 2) Consulta GET /api/v1/auth/usuarios/resumen (habilitado para todo JWT válido, sin PII sensible).
 * 3) Fallback a GET /api/v1/usuarios?limit=50 si algún ID aún falta o en entornos legados.
 */
export async function obtenerMapaUsuariosTrazabilidad(idsRequeridos = []) {
  const mapaUsuarios = new Map();

  // 1. Sembrar con el usuario autenticado actual
  try {
    const sesion = getUsuarioActual();
    if (sesion) {
      const idSesion = String(sesion.id_usuario || sesion.id || sesion.userId || '').trim();
      const nombreSesion = normalizarNombreDesdeObjetoUsuario(sesion);
      if (idSesion && nombreSesion) {
        mapaUsuarios.set(idSesion, {
          nombre: nombreSesion,
          rol: sesion.rol?.nombre_rol || sesion.rol || null,
        });
      }
    }
  } catch {
    // Ignorar errores de lectura de sesión
  }

  const idsLimpios = Array.from(
    new Set(
      (Array.isArray(idsRequeridos) ? idsRequeridos : [])
        .map((id) => String(id || '').trim())
        .filter((id) => Boolean(id) && !mapaUsuarios.has(id)),
    ),
  );

  // 2. Endpoint ligero /auth/usuarios/resumen (disponible para todos los roles autenticados)
  try {
    const respResumen = await api.get('/auth/usuarios/resumen', {
      params: idsLimpios.length > 0 ? { ids: idsLimpios.join(',') } : undefined,
      skipGlobalErrorHandler: true,
    });
    const datosResumen =
      respResumen?.data?.datos ||
      respResumen?.data?.usuarios ||
      (Array.isArray(respResumen?.data) ? respResumen.data : []);
    poblarMapaUsuarios(mapaUsuarios, datosResumen);
  } catch {
    // Continuar con fallback /usuarios
  }

  const faltanIds =
    idsLimpios.length === 0
      ? mapaUsuarios.size <= 1
      : idsLimpios.some((id) => !mapaUsuarios.has(id));

  // 3. Fallback a /usuarios (para entornos donde /auth/usuarios/resumen aún no esté desplegado)
  if (faltanIds) {
    try {
      const respUsr = await api.get('/usuarios', {
        params: { limit: 50 },
        skipGlobalErrorHandler: true,
      });
      const datosUsr =
        respUsr?.data?.datos ||
        respUsr?.data?.usuarios ||
        respUsr?.data?.data ||
        (Array.isArray(respUsr?.data) ? respUsr.data : []);
      poblarMapaUsuarios(mapaUsuarios, datosUsr);
    } catch {
      // Sin permiso usuarios:ver o servicio temporalmente inaccesible
    }
  }

  return mapaUsuarios;
}

/**
 * Recolecta todos los IDs de usuario presentes en una lista de incidencias
 * (reportantes, técnicos asignados, historial de asignaciones y ejecutores del último cambio).
 */
function extraerIdsUsuarioDeIncidencias(listaInc = []) {
  const ids = new Set();
  if (!Array.isArray(listaInc)) return [];

  for (const inc of listaInc) {
    if (!inc) continue;
    const candidatos = [
      inc.id_reportante,
      inc.reportante?.id_usuario,
      inc.reportante?.id,
      inc.id_tecnico,
      inc.id_tecnico_asignado,
      inc.orden_trabajo?.id_tecnico,
      inc.orden_trabajo?.tecnico_id,
      inc.id_usuario_ultimo_cambio,
    ];
    for (const id of candidatos) {
      if (id) ids.add(String(id).trim());
    }
    if (Array.isArray(inc.historial_asignaciones)) {
      for (const asig of inc.historial_asignaciones) {
        if (asig?.id_tecnico) ids.add(String(asig.id_tecnico).trim());
      }
    }
    if (Array.isArray(inc.ordenes_trabajo)) {
      for (const ot of inc.ordenes_trabajo) {
        if (ot?.id_tecnico) ids.add(String(ot.id_tecnico).trim());
      }
    }
  }

  return Array.from(ids).filter(Boolean);
}

/**
 * Resuelve los nombres reales del Reportante, Técnico y Ejecutor de cada evento
 * cuando el payload contiene etiquetas genéricas ("Usuario Reportante" / "Técnico Asignado").
 */
export async function enriquecerResponsablesTrazabilidad(
  payload,
  listaIncidenciasPrevia = null,
  mapaUsuariosPrevio = null,
) {
  const eventos = payload?.trazabilidad;
  if (!Array.isArray(eventos) || eventos.length === 0) return payload;

  const necesitaEnriquecer = eventos.some(
    (ev) =>
      ev?.detalles?.id_incidencia &&
      esNombreGenericoOUuid(ev?.responsable?.nombre),
  );
  if (!necesitaEnriquecer) return payload;

  try {
    const idActivoRef = payload?.activo?.id || payload?.activo?.id_activo || '';
    const listaInc = Array.isArray(listaIncidenciasPrevia)
      ? listaIncidenciasPrevia
      : await api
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
          .catch(() => []);

    const idsRequeridos = extraerIdsUsuarioDeIncidencias(listaInc);
    const mapaUsuarios =
      mapaUsuariosPrevio instanceof Map
        ? mapaUsuariosPrevio
        : await obtenerMapaUsuariosTrazabilidad(idsRequeridos);

    const mapaPorIncidencia = new Map();
    if (Array.isArray(listaInc)) {
      for (const inc of listaInc) {
        const idInc = String(inc?.id_incidencia || inc?.id || '').trim();
        if (!idInc) continue;

        const idRep = String(
          inc?.id_reportante || inc?.reportante?.id_usuario || inc?.reportante?.id || '',
        ).trim();
        const nombreRep = resolverNombreReal({
          nombreDirecto: inc?.nombre_reportante,
          objetoUsuario: inc?.reportante,
          idUsuario: idRep,
          mapaUsuarios,
          rolFallback: 'Reportante',
        });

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
        const nombreTec = resolverNombreReal({
          nombreDirecto: orden?.nombre_tecnico || inc?.nombre_tecnico || inc?.tecnico_asignado,
          objetoUsuario: orden?.tecnico,
          idUsuario: idTec,
          mapaUsuarios,
          rolFallback: 'Técnico',
        });

        const idEjecutor = String(inc?.id_usuario_ultimo_cambio || idTec || '').trim();
        const nombreEjecutor = resolverNombreReal({
          nombreDirecto:
            inc?.nombre_usuario_ultimo_cambio || orden?.nombre_tecnico || inc?.nombre_tecnico,
          idUsuario: idEjecutor,
          mapaUsuarios,
          rolFallback: 'Responsable',
        });

        mapaPorIncidencia.set(idInc, {
          nombreRep: !esNombreGenericoOUuid(nombreRep) ? nombreRep : '',
          nombreTec: !esNombreGenericoOUuid(nombreTec) ? nombreTec : '',
          nombreEjecutor: !esNombreGenericoOUuid(nombreEjecutor) ? nombreEjecutor : '',
        });
      }
    }

    if (mapaPorIncidencia.size === 0) return payload;

    const trazabilidadEnriquecida = eventos.map((ev) => {
      const idInc = String(ev?.detalles?.id_incidencia || '').trim();
      const info = idInc ? mapaPorIncidencia.get(idInc) : null;
      if (!info) return ev;

      const nombreActual = String(ev?.responsable?.nombre || '').trim();
      if (!esNombreGenericoOUuid(nombreActual)) return ev;

      if (ev.tipo === 'fallo' || nombreActual.toLowerCase() === 'usuario reportante') {
        if (!info.nombreRep) return ev;
        return {
          ...ev,
          responsable: {
            ...(ev.responsable || { rol: 'Reportante' }),
            nombre: info.nombreRep,
            avatar: obtenerIniciales(info.nombreRep),
          },
        };
      }

      if (ev.tipo === 'resolucion') {
        const nombreFinal = info.nombreEjecutor || info.nombreTec;
        if (!nombreFinal) return ev;
        const descActual = String(ev.descripcion || '');
        const descActualizada = descActual.includes('Técnico Asignado')
          ? descActual.replace('Técnico Asignado', nombreFinal)
          : descActual;
        return {
          ...ev,
          descripcion: descActualizada,
          responsable: {
            ...(ev.responsable || { rol: 'Técnico' }),
            nombre: nombreFinal,
            avatar: obtenerIniciales(nombreFinal),
          },
        };
      }

      if (
        ev.tipo === 'mantenimiento' ||
        nombreActual.toLowerCase() === 'técnico asignado' ||
        nombreActual.toLowerCase() === 'tecnico asignado'
      ) {
        if (!info.nombreTec) return ev;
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

/**
 * Construye los eventos reales del ciclo de vida de una incidencia (reporte,
 * asignación de orden técnica y resolución/rechazo) asignando el nombre real
 * de quien ejecutó cada acción.
 */
export const construirEventosDeIncidencia = (incidencia, mapaUsuarios = new Map()) => {
  const idIncidencia = String(incidencia?.id_incidencia || incidencia?.id || '');
  if (!idIncidencia) return [];

  const eventos = [];
  const estadoIncidencia =
    (typeof incidencia.estado === 'object'
      ? incidencia.estado?.nombre_estado
      : incidencia.estado) || 'Reportada';
  const estadoNormalizado = String(estadoIncidencia).trim().toLowerCase();

  const idReportante = String(
    incidencia.id_reportante ||
      incidencia.reportante?.id_usuario ||
      incidencia.reportante?.id ||
      '',
  ).trim();
  const nombreReportante = resolverNombreReal({
    nombreDirecto: incidencia.nombre_reportante,
    objetoUsuario: incidencia.reportante,
    idUsuario: idReportante,
    mapaUsuarios,
    rolFallback: 'Reportante',
  });

  // 1. Hito de reporte inicial de la incidencia (ejecutado por el reportante real)
  eventos.push({
    id: `INC-${idIncidencia.substring(0, 8)}`,
    fecha: incidencia.fecha_creacion
      ? new Date(incidencia.fecha_creacion).toISOString()
      : null,
    tipo: 'fallo',
    tipoLabel: 'Avería / Incidencia Reportada',
    titulo: `Incidencia Registrada: ${incidencia.titulo || 'Reporte de falla'}`,
    descripcion: incidencia.descripcion || 'Falla reportada sobre el activo.',
    estadoAnterior: 'OPERATIVO',
    estadoNuevo: 'EN_REVISION',
    responsable: {
      nombre: nombreReportante,
      rol: 'Reportante',
      avatar: obtenerIniciales(nombreReportante),
    },
    detalles: {
      id_incidencia: idIncidencia,
      prioridad: incidencia.prioridad || 'media',
      estado_incidencia: estadoIncidencia,
      fecha_creacion: incidencia.fecha_creacion,
    },
  });

  // 2. Hitos de asignación de orden de trabajo (técnico responsable real)
  const ordenes =
    Array.isArray(incidencia.historial_asignaciones) && incidencia.historial_asignaciones.length > 0
      ? incidencia.historial_asignaciones
      : incidencia.orden_trabajo
        ? [incidencia.orden_trabajo]
        : [];

  for (const ot of ordenes) {
    const idOrden = String(ot?.id_orden || '').trim();
    if (!idOrden) continue;
    const idTecnico = String(ot?.id_tecnico || ot?.tecnico_id || '').trim();
    const nombreTecnico = resolverNombreReal({
      nombreDirecto: ot?.nombre_tecnico || incidencia.nombre_tecnico || incidencia.tecnico_asignado,
      objetoUsuario: ot?.tecnico,
      idUsuario: idTecnico,
      mapaUsuarios,
      rolFallback: 'Técnico',
    });

    eventos.push({
      id: `OT-${idOrden.substring(0, 8)}`,
      fecha: ot.fecha_creacion
        ? new Date(ot.fecha_creacion).toISOString()
        : incidencia.fecha_asignacion
          ? new Date(incidencia.fecha_asignacion).toISOString()
          : incidencia.fecha_creacion
            ? new Date(incidencia.fecha_creacion).toISOString()
            : null,
      tipo: 'mantenimiento',
      tipoLabel: 'Orden de Trabajo Asignada',
      titulo: `Intervención Técnica: ${incidencia.titulo || 'Atención de falla'}`,
      descripcion: ot.diagnostico_tecnico
        ? `Orden asignada a ${nombreTecnico}. Diagnóstico: ${ot.diagnostico_tecnico}`
        : `Orden de trabajo asignada al técnico ${nombreTecnico}.`,
      estadoAnterior: 'EN_REVISION',
      estadoNuevo: 'EN_MANTENIMIENTO',
      responsable: {
        nombre: nombreTecnico,
        rol: 'Técnico',
        avatar: obtenerIniciales(nombreTecnico),
      },
      detalles: {
        id_incidencia: idIncidencia,
        id_orden: idOrden,
        diagnostico_tecnico: ot.diagnostico_tecnico || undefined,
      },
    });
  }

  // 3. Hito de cierre / verificación / resolución (flujo de 8 estados + compatibilidad histórica)
  if (
    estadoNormalizado === 'resuelta' ||
    estadoNormalizado === 'verificada' ||
    estadoNormalizado === 'cerrada' ||
    estadoNormalizado === 'rechazada'
  ) {
    const esCerradaSinResolucion =
      estadoNormalizado === 'rechazada' ||
      (estadoNormalizado === 'cerrada' && ordenes.length === 0);
    const ordenVigente = ordenes[0] || incidencia.orden_trabajo || null;
    const idEjecutor = String(
      incidencia.id_usuario_ultimo_cambio ||
        ordenVigente?.id_tecnico ||
        incidencia.id_tecnico ||
        '',
    ).trim();
    const nombreEjecutor = resolverNombreReal({
      nombreDirecto:
        incidencia.nombre_usuario_ultimo_cambio ||
        ordenVigente?.nombre_tecnico ||
        incidencia.nombre_tecnico ||
        incidencia.tecnico_asignado,
      idUsuario: idEjecutor,
      mapaUsuarios,
      rolFallback:
        esCerradaSinResolucion || estadoNormalizado === 'cerrada' || estadoNormalizado === 'verificada'
          ? 'Supervisor'
          : 'Técnico',
    });

    const diagnostico =
      incidencia.diagnostico_tecnico ||
      ordenVigente?.diagnostico_tecnico ||
      incidencia.comentario_ultimo_cambio ||
      '';

    eventos.push({
      id: `RES-${idIncidencia.substring(0, 8)}`,
      fecha: incidencia.fecha_ultimo_cambio
        ? new Date(incidencia.fecha_ultimo_cambio).toISOString()
        : incidencia.fecha_cierre
          ? new Date(incidencia.fecha_cierre).toISOString()
          : incidencia.fecha_creacion
            ? new Date(incidencia.fecha_creacion).toISOString()
            : null,
      tipo: 'resolucion',
      tipoLabel: esCerradaSinResolucion
        ? 'Incidencia Cerrada sin Intervención'
        : estadoNormalizado === 'cerrada'
          ? 'Incidencia Cerrada'
          : estadoNormalizado === 'verificada'
            ? 'Resolución Verificada'
            : 'Incidencia Resuelta',
      titulo: esCerradaSinResolucion
        ? `Incidencia Cerrada: ${incidencia.titulo || 'Reporte de falla'}`
        : estadoNormalizado === 'cerrada'
          ? `Cierre Definitivo: ${incidencia.titulo || 'Reporte de falla'}`
          : estadoNormalizado === 'verificada'
            ? `Resolución Verificada: ${incidencia.titulo || 'Reporte de falla'}`
            : `Resolución Completada: ${incidencia.titulo || 'Reporte de falla'}`,
      descripcion: diagnostico
        ? `${diagnostico}`
        : esCerradaSinResolucion
          ? `Incidencia cerrada por ${nombreEjecutor} sin intervención técnica.`
          : estadoNormalizado === 'cerrada'
            ? `Incidencia cerrada definitivamente por ${nombreEjecutor}.`
            : `Incidencia resuelta por ${nombreEjecutor}. Activo retornado a estado operativo.`,
      estadoAnterior: esCerradaSinResolucion ? 'EN_REVISION' : 'EN_MANTENIMIENTO',
      estadoNuevo: 'OPERATIVO',
      responsable: {
        nombre: nombreEjecutor,
        rol:
          esCerradaSinResolucion || estadoNormalizado === 'cerrada' || estadoNormalizado === 'verificada'
            ? 'Responsable de Cierre'
            : 'Técnico',
        avatar: obtenerIniciales(nombreEjecutor),
      },
      detalles: {
        id_incidencia: idIncidencia,
        id_orden: ordenVigente?.id_orden || undefined,
        estado_incidencia: estadoIncidencia,
        diagnostico_tecnico: diagnostico || undefined,
      },
    });
  }

  return eventos;
};

const normalizarTextoFiltro = (valor) =>
  String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

/**
 * Filtra localmente la lista de activos de trazabilidad por búsqueda libre
 * (nombre, código QR, ubicación, categoría, modelo, número de serie o UUID),
 * estado operativo y categoría.
 */
export function filtrarActivosTrazabilidad(
  activos = [],
  { busqueda = '', filtroEstado = 'TODOS', filtroCategoria = 'TODAS' } = {},
) {
  if (!Array.isArray(activos) || activos.length === 0) return [];

  const termino = normalizarTextoFiltro(busqueda);
  const estadoObj = String(filtroEstado || 'TODOS').trim().toUpperCase();
  const categoriaObj = String(filtroCategoria || 'TODAS').trim().toUpperCase();

  return activos.filter((activo) => {
    if (!activo) return false;

    if (estadoObj !== 'TODOS') {
      const estadoActivo = String(activo.estado || '').trim().toUpperCase();
      if (estadoActivo !== estadoObj) return false;
    }

    if (categoriaObj !== 'TODAS') {
      const catActivo = String(activo.categoria || '').trim().toUpperCase();
      if (catActivo !== categoriaObj) return false;
    }

    if (!termino) return true;

    const camposBuscables = [
      activo.nombre,
      activo.codigoQr,
      activo.id,
      activo.uuid,
      activo.ubicacion,
      activo.categoria,
      activo.modelo,
      activo.numeroSerie,
      activo.estado,
    ];

    return camposBuscables.some((campo) => normalizarTextoFiltro(campo).includes(termino));
  });
}

/**
 * Obtiene el catálogo real de activos desde GET /api/v1/activos vía api.js
 * (con soporte automático de JWT, refresh 401, Kill Switch 503 y respaldo IndexedDB offline).
 */
export async function obtenerActivosParaTrazabilidad({ limit = 50, page = 1, busqueda = '' } = {}) {
  try {
    const params = { limit, page };
    if (typeof busqueda === 'string' && busqueda.trim()) {
      params.busqueda = busqueda.trim();
    }

    const respuesta = await api.get('/activos', {
      params,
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
            codigoQr: activo.codigoQr || activo.codigo_qr || '',
            nombre: activo.nombre || 'Activo sin nombre',
            categoria: activo.categoria || 'OTRO',
            ubicacion: activo.ubicacion || 'Sin ubicación',
            estado: activo.estadoActual || activo.estado || 'OPERATIVO',
            modelo: activo.modelo || '',
            numeroSerie: activo.numeroSerie || activo.numero_serie || '',
            fechaRegistro: activo.fechaRegistro || activo.fecha_registro || null,
          }))
          .filter((activo) => Boolean(activo.id))
      : [];

    return {
      ok: true,
      status: respuesta.status || 200,
      datos: activosNormalizados,
      hayMas: activosNormalizados.length >= limit,
      desdeCacheOffline: Boolean(respuesta.fromOfflineCache),
    };
  } catch (error) {
    return {
      ok: false,
      status: error?.response?.status ?? 0,
      mensaje: extraerMensajeErrorTrazabilidad(error),
      datos: [],
      hayMas: false,
    };
  }
}

/**
 * Consulta GET /api/v1/activos/{id_activo}/trazabilidad a través de api.js y compone
 * el historial de incidencias, órdenes y resoluciones desde GET /api/v1/incidencias?id_activo=<uuid>
 * identificando con su nombre real al usuario responsable de cada acción.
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
  let mapaUsuarios = null;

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
        const idsUsuarios = extraerIdsUsuarioDeIncidencias(listaIncidenciasObtenidas);
        const faltaAlgunNombre = listaIncidenciasObtenidas.some(
          (inc) =>
            esNombreGenericoOUuid(inc?.nombre_reportante) ||
            (inc?.orden_trabajo?.id_tecnico &&
              esNombreGenericoOUuid(inc?.orden_trabajo?.nombre_tecnico)) ||
            (inc?.id_usuario_ultimo_cambio &&
              esNombreGenericoOUuid(inc?.nombre_usuario_ultimo_cambio)),
        );

        mapaUsuarios = faltaAlgunNombre
          ? await obtenerMapaUsuariosTrazabilidad(idsUsuarios)
          : new Map();

        const eventosExistentes = new Set(payload.trazabilidad.map((evento) => evento.id));
        let fallosAgregados = 0;
        let mantenimientosAgregados = 0;
        let resolucionesAgregadas = 0;

        for (const incidencia of listaIncidenciasObtenidas) {
          const eventosInc = construirEventosDeIncidencia(incidencia, mapaUsuarios);
          for (const ev of eventosInc) {
            if (!ev || eventosExistentes.has(ev.id)) continue;

            if (ev.tipo === 'fallo') fallosAgregados += 1;
            else if (ev.tipo === 'mantenimiento') mantenimientosAgregados += 1;
            else if (ev.tipo === 'resolucion') resolucionesAgregadas += 1;

            if (!tipoFiltro || tipoFiltro === 'todos' || tipoFiltro === ev.tipo) {
              payload.trazabilidad.push(ev);
              eventosExistentes.add(ev.id);
            }
          }
        }

        const totalAgregados = fallosAgregados + mantenimientosAgregados + resolucionesAgregadas;
        if (totalAgregados > 0) {
          payload.trazabilidad.sort(
            (eventoA, eventoB) => new Date(eventoB.fecha) - new Date(eventoA.fecha),
          );
          if (payload.resumenEstadistico) {
            payload.resumenEstadistico = {
              ...payload.resumenEstadistico,
              totalFallos: (payload.resumenEstadistico.totalFallos || 0) + fallosAgregados,
              totalMantenimientos:
                (payload.resumenEstadistico.totalMantenimientos || 0) + mantenimientosAgregados,
              totalResoluciones:
                (payload.resumenEstadistico.totalResoluciones || 0) + resolucionesAgregadas,
              totalHitos: (payload.resumenEstadistico.totalHitos || 0) + totalAgregados,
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
    mapaUsuarios,
  );

  return {
    ok: true,
    status: respuestaTrazabilidad.status || 200,
    data: payloadEnriquecido,
    origen: respuestaTrazabilidad.fromOfflineCache ? 'offline_cache' : 'api',
  };
}
