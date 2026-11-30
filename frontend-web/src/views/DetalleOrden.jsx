import React, { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  FiChevronRight,
  FiBox,
  FiClock,
  FiUser,
  FiInfo,
  FiCheckCircle,
  FiShield,
  FiFileText,
  FiImage,
  FiExternalLink,
  FiZoomIn,
} from 'react-icons/fi';
import StatusBadge from '../components/StatusBadge';
import SkeletonCard from '../components/SkeletonCard';
import ModalCierreMantenimiento from '../components/ModalCierreMantenimiento';
import ModalPrevisualizadorImagen from '../components/ModalPrevisualizadorImagen';
import { getUsuarioActual, hasPermission } from '../services/authService';
import { useWebSocket } from '../hooks/useWebSocket';
import { formatearNombreEstadoCanonico } from '../utils/realtimeIncidencias';
import { formatearFechaHoraChile } from '../utils/fechaChile';
import api from '../services/api';
import DiagnosticoTecnico from '../components/DiagnosticoTecnico';

const esUuid = (valor) =>
  typeof valor === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(valor);

const formatearNombreUsuario = (usuario) => {
  if (!usuario || typeof usuario !== 'object') return null;
  const completo = `${usuario.nombre || ''} ${usuario.apellido || ''}`.trim();
  return completo || usuario.nombre || usuario.correo || usuario.email || null;
};

const esNombreValidoTecnico = (valor) =>
  typeof valor === 'string' &&
  valor.trim().length > 0 &&
  !esUuid(valor.trim()) &&
  valor.trim() !== 'Técnico Asignado';

const resolverNombreTecnicoPorId = async (idTecnico) => {
  if (!idTecnico) return null;
  const idObjetivo = String(idTecnico).trim().toLowerCase();

  // 1. Endpoint ligero GET /usuarios/resumen?ids=... (disponible para todo usuario autenticado según OpenAPI)
  try {
    const respResumen = await api.get('/usuarios/resumen', {
      params: { ids: idTecnico },
      skipGlobalErrorHandler: true,
    });
    const listaResumen =
      respResumen?.data?.datos ||
      respResumen?.data?.usuarios ||
      (Array.isArray(respResumen?.data) ? respResumen.data : []);
    const encontrado = Array.isArray(listaResumen)
      ? listaResumen.find(
        (u) => String(u?.id_usuario || u?.id || '').trim().toLowerCase() === idObjetivo
      )
      : null;
    const nombre = formatearNombreUsuario(encontrado);
    if (esNombreValidoTecnico(nombre)) return nombre;
  } catch {
    // Continuar con fallback a /usuarios
  }

  // 2. Fallback a GET /usuarios (disponible para SUPERVISOR / ADMINISTRADOR con permiso usuarios:ver)
  try {
    const respUsuarios = await api.get('/usuarios', {
      params: { limit: 50 },
      skipGlobalErrorHandler: true,
    });
    const listaUsuarios =
      respUsuarios?.data?.datos ||
      respUsuarios?.data?.usuarios ||
      respUsuarios?.data?.data ||
      (Array.isArray(respUsuarios?.data) ? respUsuarios.data : []);
    const encontrado = Array.isArray(listaUsuarios)
      ? listaUsuarios.find(
        (u) => String(u?.id_usuario || u?.id || '').trim().toLowerCase() === idObjetivo
      )
      : null;
    const nombre = formatearNombreUsuario(encontrado);
    if (esNombreValidoTecnico(nombre)) return nombre;
  } catch {
    // Sin permiso usuarios:ver o servicio temporalmente inaccesible
  }

  return null;
};

const DetalleOrden = () => {
  const { idOrden } = useParams();
  const [orden, setOrden] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [tecnicoActual] = useState(() => getUsuarioActual());
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [imagenModal, setImagenModal] = useState({ url: null, nombre: null });

  const cargarOrden = async () => {
    try {
      setLoading(true);
      const response = await api.get(`/ordenes-trabajo/${idOrden}`);
      if (response.data) {
        const apiOrden = response.data;
        const idTecnico = apiOrden.id_tecnico;
        const idUsuarioSesion =
          tecnicoActual?.id_usuario || tecnicoActual?.id || tecnicoActual?.userId || null;
        const esMiOrden = Boolean(
          idUsuarioSesion &&
          idTecnico &&
          String(idTecnico).toLowerCase() === String(idUsuarioSesion).toLowerCase()
        );
        const nombreSesionCompleto = formatearNombreUsuario(tecnicoActual);

        let tecnicoNombre =
          (esNombreValidoTecnico(apiOrden.tecnico_nombre) && apiOrden.tecnico_nombre.trim()) ||
          (esNombreValidoTecnico(apiOrden.nombre_tecnico) && apiOrden.nombre_tecnico.trim()) ||
          formatearNombreUsuario(apiOrden.tecnico) ||
          null;

        if (!tecnicoNombre && esMiOrden && esNombreValidoTecnico(nombreSesionCompleto)) {
          tecnicoNombre = nombreSesionCompleto;
        }

        if (!tecnicoNombre && idTecnico) {
          tecnicoNombre = await resolverNombreTecnicoPorId(idTecnico);
        }

        if (!tecnicoNombre) {
          tecnicoNombre = idTecnico
            ? `Técnico (${String(idTecnico).substring(0, 8)})`
            : 'Sin técnico asignado';
        }

        const idActivo = apiOrden.incidencia?.id_activo || apiOrden.id_activo || null;
        let nombreActivo = apiOrden.incidencia?.nombre_activo || apiOrden.nombre_activo || null;
        let codigoQrActivo = apiOrden.incidencia?.codigo_qr_activo || apiOrden.codigo_qr_activo || null;

        if ((!nombreActivo || esUuid(nombreActivo)) && idActivo) {
          try {
            const activoResp = await api.get(
              `/activos/validar-qr?codigoQr=${encodeURIComponent(idActivo)}`,
              { skipGlobalErrorHandler: true },
            );
            if (activoResp.data?.valido && activoResp.data?.activo) {
              nombreActivo = activoResp.data.activo.nombre || nombreActivo;
              codigoQrActivo =
                activoResp.data.activo.codigoQr ||
                activoResp.data.activo.codigo_qr ||
                codigoQrActivo;
            }
          } catch {
            // Silencioso
          }
        }

        const estadoHistorial =
          apiOrden.incidencia?.historial_estados?.[0]?.estado?.nombre_estado || null;

        const idIncidenciaResuelto = apiOrden.id_incidencia || apiOrden.incidencia_id;

        let resolucionApi = null;

        if (idIncidenciaResuelto) {
          try {
            const historialResp = await api.get(
              `/incidencias/${idIncidenciaResuelto}/historial`,
              { skipGlobalErrorHandler: true }
            );

            const historial = Array.isArray(historialResp.data)
              ? historialResp.data
              : [];

            const eventoResolucion = [...historial]
              .reverse()
              .find((evento) =>
                Number(evento.estado?.id_estado ?? evento.id_estado) === 6
              );

            resolucionApi = eventoResolucion?.comentario || null;
          } catch {
          }
        }


        let evidenciasNormalizadas = Array.isArray(apiOrden.incidencia?.evidencias)
          ? apiOrden.incidencia.evidencias
          : null;
        let descripcionIncidencia =
          apiOrden.incidencia?.descripcion || apiOrden.descripcion || null;
        let prioridadIncidencia =
          apiOrden.incidencia?.prioridad || apiOrden.prioridad || null;

        if (idIncidenciaResuelto && (!evidenciasNormalizadas || !descripcionIncidencia)) {
          try {
            const [incResp, evResp] = await Promise.all([
              !descripcionIncidencia
                ? api.get(`/incidencias/${idIncidenciaResuelto}`, { skipGlobalErrorHandler: true }).catch(() => null)
                : Promise.resolve(null),
              !evidenciasNormalizadas
                ? api.get(`/incidencias/${idIncidenciaResuelto}/evidencias`, { skipGlobalErrorHandler: true }).catch(() => null)
                : Promise.resolve(null),
            ]);
            if (incResp?.data) {
              descripcionIncidencia = incResp.data.descripcion || descripcionIncidencia;
              prioridadIncidencia = incResp.data.prioridad || prioridadIncidencia;
              if (!evidenciasNormalizadas && Array.isArray(incResp.data.evidencias)) {
                evidenciasNormalizadas = incResp.data.evidencias;
              }
            }
            if (!evidenciasNormalizadas && Array.isArray(evResp?.data)) {
              evidenciasNormalizadas = evResp.data;
            }
          } catch {
            // Silencioso: conservar los datos ya recibidos desde la orden
          }
        }

        const evidenciasLimpias = (Array.isArray(evidenciasNormalizadas) ? evidenciasNormalizadas : [])
          .map((ev, index) => ({
            id_evidencia: ev.id_evidencia || ev.id || `ev-${index}`,
            url: ev.url_evidencia || ev.url_cloudinary || ev.url || null,
            tipo: ev.tipo?.nombre_tipo || ev.tipo_evidencia?.nombre_tipo || 'Evidencia fotográfica',
            fecha_creacion: ev.fecha_creacion || null,
          }))
          .filter((ev) => Boolean(ev.url));

        setOrden({
          ...apiOrden,
          id_orden: apiOrden.id_orden || idOrden,
          incidencia_id: idIncidenciaResuelto,
          incidencia_titulo: apiOrden.incidencia?.titulo || 'Orden de Trabajo',
          incidencia_descripcion: descripcionIncidencia,
          incidencia_prioridad: prioridadIncidencia,
          evidencias: evidenciasLimpias,
          id_activo: idActivo || 'N/A',
          nombre_activo: nombreActivo,
          codigo_qr_activo: codigoQrActivo,
          estado: formatearNombreEstadoCanonico(
            estadoHistorial || apiOrden.estado || (apiOrden.fecha_cierre ? 'Resuelta' : 'Asignada')
          ),
          tecnico_nombre: tecnicoNombre,
          tecnico_id: apiOrden.id_tecnico,
          fecha_emision: apiOrden.fecha_creacion || null,
          resolucion: resolucionApi,
          diagnostico_tecnico: apiOrden.diagnostico_tecnico || null,
          fechaCierre: apiOrden.fecha_cierre || null,
        });
      }
    } catch (apiErr) {
      setError(apiErr);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void cargarOrden();
  }, [idOrden]);

  // TAL-187: Sincronización en vivo del estado y asignación de la orden vía WebSocket
  useWebSocket(
    {
      onIncidenciaActualizada: (payload) => {
        setOrden((prev) => {
          if (!prev) return prev;
          const idIncEvento = payload?.id_incidencia || payload?.id;
          if (idIncEvento && String(idIncEvento) !== String(prev.incidencia_id)) {
            return prev;
          }
          return {
            ...prev,
            estado: payload?.nuevo_estado
              ? formatearNombreEstadoCanonico(payload.nuevo_estado)
              : prev.estado,
            ...(payload?.tipo_evento === 'ASIGNACION_ORDEN' && payload?.usuario_responsable
              ? { tecnico_id: payload.usuario_responsable }
              : {}),
          };
        });
      },
    },
    { idIncidencia: orden?.incidencia_id },
  );

  const handleCierreExitoso = (datosActualizados) => {
    setOrden((prev) => ({
      ...prev,
      estado: datosActualizados?.estado || 'Resuelta',
      resolucion: datosActualizados.resolucion,
      fechaCierre: datosActualizados.fechaCierre,
    }));
  };

  if (loading) {
    return (
      <SkeletonCard
        tipo="detalle"
        etiquetaCarga="Cargando detalles de la orden..."
      />
    );
  }

  if (error || !orden) {
    return (
      <div role="alert" className="p-8 text-center text-red-700 font-medium">
        Error al cargar la orden de trabajo.
      </div>
    );
  }

  // Validación combinada PBAC + Ownership: permiso técnico vigente y titularidad sobre la orden
  const idUsuarioActual =
    tecnicoActual?.id_usuario || tecnicoActual?.id || tecnicoActual?.userId || null;
  const tienePermisoOperativoTecnico = hasPermission(['ordenes:diagnosticar', 'incidencias:resolver']);
  const esTecnicoAsignado = Boolean(
    tienePermisoOperativoTecnico &&
    orden.tecnico_id &&
    idUsuarioActual &&
    String(orden.tecnico_id).toLowerCase() === String(idUsuarioActual).toLowerCase()
  );

  const estaEnReparacion =
    orden.estado?.toLowerCase() === 'en reparación';

  const puedeRegistrarResolucion =
    esTecnicoAsignado &&
    estaEnReparacion &&
    hasPermission('incidencias:resolver');


  const nombreUsuarioActual = formatearNombreUsuario(tecnicoActual) || 'Usuario actual';
  const rolUsuarioActual =
    tecnicoActual?.rol?.nombre_rol ||
    (typeof tecnicoActual?.rol === 'string' ? tecnicoActual.rol : null);
  const nombrePerfilActual = rolUsuarioActual
    ? `${nombreUsuarioActual} (${rolUsuarioActual})`
    : nombreUsuarioActual;

  const estaCompletada =
    orden.estado?.toLowerCase() === 'completada' ||
    orden.estado?.toLowerCase() === 'resuelta' ||
    orden.estado?.toLowerCase() === 'verificada' ||
    orden.estado?.toLowerCase() === 'cerrada' ||
    orden.estado?.toLowerCase() === 'rechazada';

  return (
    <div className="max-w-4xl mx-auto space-y-6 animate-fade-in">
      {/* Navegación tipo Breadcrumbs */}
      <nav aria-label="Ruta de navegación" className="flex items-center gap-2 text-sm text-gray-600">
        <Link
          to="/dashboard"
          className="hover:text-blue-700 transition-colors rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          Inicio
        </Link>
        <FiChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
        <Link
          to="/incidencias"
          className="hover:text-blue-700 transition-colors rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          Órdenes
        </Link>
        <FiChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
        <span className="font-semibold text-gray-900" aria-current="page">
          Detalle de Orden {orden.id_orden}
        </span>
      </nav>

      {/* Encabezado Principal de la Orden */}
      <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-5 sm:p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 border-b border-gray-100 pb-5">
          <div>
            <div className="flex items-center gap-3 mb-2 flex-wrap">
              <h2 className="text-2xl font-bold text-gray-900 tracking-tight">Orden de Trabajo</h2>
              <span className="font-mono text-sm bg-gray-100 text-gray-700 px-2.5 py-1 rounded-md border border-gray-200 font-semibold">
                {orden.id_orden}
              </span>
            </div>
            <p className="text-gray-700 font-medium text-base">{orden.incidencia_titulo}</p>
          </div>
          <div className="flex flex-col items-start md:items-end gap-1.5">
            <StatusBadge status={orden.estado} />
            <span className="text-xs text-gray-600 flex items-center gap-1 mt-1 font-mono">
              <FiClock className="w-3.5 h-3.5" aria-hidden="true" /> Emisión:{' '}
              {formatearFechaHoraChile(orden.fecha_emision, {}, orden.fecha_emision || 'Sin fecha')}
            </span>
          </div>
        </div>

        {/* Detalles e Instrucciones */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-1">
            <h3 className="text-xs uppercase tracking-wider text-gray-600 font-semibold mb-1">
              Técnico Designado
            </h3>
            <div className="flex items-center gap-2 text-gray-900 font-semibold text-base">
              <div className="w-7 h-7 rounded-full bg-blue-100 text-blue-700 font-bold text-xs flex items-center justify-center">
                <FiUser className="w-4 h-4" aria-hidden="true" />
              </div>
              <span>
                {esTecnicoAsignado && formatearNombreUsuario(tecnicoActual)
                  ? formatearNombreUsuario(tecnicoActual)
                  : orden.tecnico_nombre}
              </span>
            </div>
          </div>

          <div className="space-y-1">
            <h3 className="text-xs uppercase tracking-wider text-gray-600 font-semibold mb-1">
              Incidencia y Activo Asociado
            </h3>
            <div className="flex items-center flex-wrap gap-2 text-gray-800 font-medium text-sm">
              <FiBox className="w-4 h-4 text-orange-600 flex-shrink-0" aria-hidden="true" />
              {orden.incidencia_id ? (
                <Link
                  to={`/incidencias/${orden.incidencia_id}`}
                  className="inline-flex items-center gap-1 font-mono text-xs text-primary hover:underline rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  title="Ver ficha completa e historial de la incidencia"
                >
                  <span>{orden.incidencia_id}</span>
                  <FiExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              ) : (
                <span>Sin incidencia</span>
              )}
              <span className="text-gray-600">•</span>
              <span className="font-mono text-xs bg-gray-100 px-2 py-0.5 rounded text-gray-700">
                {orden.nombre_activo
                  ? `${orden.nombre_activo}${orden.codigo_qr_activo ? ` (${orden.codigo_qr_activo})` : ''}`
                  : orden.id_activo
                    ? esUuid(orden.id_activo)
                      ? `ID ${orden.id_activo.substring(0, 8)}`
                      : orden.id_activo
                    : 'Sin activo asociado'}
              </span>
              {orden.incidencia_prioridad ? (
                <StatusBadge status={orden.incidencia_prioridad} />
              ) : (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-gray-100 text-gray-600 border border-gray-200">
                  Sin clasificar
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Descripción completa de la incidencia */}
        <div className="pt-4 border-t border-gray-100 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="text-xs uppercase tracking-wider text-gray-600 font-semibold flex items-center gap-1.5">
              <FiInfo className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
              <span>Descripción de la Incidencia</span>
            </h3>
            {orden.incidencia_id && (
              <Link
                to={`/incidencias/${orden.incidencia_id}`}
                className="text-xs font-semibold text-primary hover:underline inline-flex items-center gap-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <span>Ver historial completo</span>
                <FiExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            )}
          </div>
          <div className="bg-gray-50 p-4 rounded-xl border border-gray-200 text-sm text-gray-800 whitespace-pre-wrap leading-relaxed">
            {orden.incidencia_descripcion || 'Sin descripción registrada en el reporte de incidencia.'}
          </div>
        </div>

        {/* Evidencias fotográficas de la incidencia */}
        <div className="pt-4 border-t border-gray-100 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs uppercase tracking-wider text-gray-600 font-semibold flex items-center gap-1.5">
              <FiImage className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
              <span>Evidencias Fotográficas</span>
              <span className="font-mono text-[11px] bg-gray-100 text-gray-700 px-2 py-0.5 rounded-full border border-gray-200">
                {Array.isArray(orden.evidencias) ? orden.evidencias.length : 0}
              </span>
            </h3>
          </div>

          {Array.isArray(orden.evidencias) && orden.evidencias.length > 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {orden.evidencias.map((ev, index) => (
                <button
                  key={ev.id_evidencia || index}
                  type="button"
                  onClick={() =>
                    setImagenModal({
                      url: ev.url,
                      nombre: `${ev.tipo} #${index + 1}`,
                    })
                  }
                  className="group relative rounded-xl overflow-hidden border border-gray-200 bg-gray-100 aspect-video text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  aria-label={`Ampliar ${ev.tipo} ${index + 1}`}
                >
                  <img
                    src={ev.url}
                    alt={`${ev.tipo} ${index + 1} de la incidencia ${orden.incidencia_titulo}`}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                    loading="lazy"
                  />
                  <div className="absolute inset-0 bg-gray-900/0 group-hover:bg-gray-900/35 transition-colors flex items-center justify-center">
                    <span className="opacity-0 group-hover:opacity-100 transition-opacity inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/95 text-gray-900 text-xs font-semibold shadow-sm">
                      <FiZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
                      Ver
                    </span>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs text-gray-600 bg-gray-50 border border-dashed border-gray-300 rounded-xl px-4 py-3">
              Esta incidencia no tiene evidencias fotográficas adjuntas.
            </p>
          )}
        </div>
      </div>

      {orden.estado?.toLowerCase() === 'en diagnóstico' &&
        esTecnicoAsignado &&
        hasPermission('ordenes:diagnosticar') && (
          <DiagnosticoTecnico
            idOrden={orden.id_orden}
            diagnosticoInicial={orden.diagnostico_tecnico || ''}
            onGuardado={cargarOrden}
          />
        )}

      {/* SECCIÓN FINALIZATIVA: SEGÚN ESTADO Y OWNERSHIP DEL TÉCNICO */}
      {estaCompletada ? (
        /* VISTA: MANTENIMIENTO YA CONFIRMADO Y COMPLETADO */
        <div
          id="seccion-reporte-cierre"
          className="bg-white rounded-2xl shadow-sm border border-emerald-200 p-6 space-y-5"
        >
          <div className="flex items-center justify-between border-b border-emerald-100 pb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center flex-shrink-0">
                <FiCheckCircle className="w-6 h-6" aria-hidden="true" />
              </div>
              <div>
                <h2 className="font-bold text-lg text-emerald-950">Mantenimiento Técnico Completado</h2>
                <p className="text-xs text-emerald-800">
                  El técnico responsable ha cerrado esta tarea y rendido cuentas de su trabajo.
                </p>
              </div>
            </div>
            <span className="px-3 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
              {orden.estado || 'Resuelta'}
            </span>
          </div>

          <div className="space-y-1.5 pt-2">
            <span className="text-xs uppercase font-bold text-gray-600 flex items-center gap-1">
              <FiFileText className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
              Diagnóstico técnico
            </span>

            <div className="bg-gray-50 p-4 rounded-xl border border-gray-200 text-sm text-gray-800 whitespace-pre-wrap leading-relaxed">
              {orden.diagnostico_tecnico ||
                'Sin diagnóstico registrado.'}
            </div>
          </div>

          <div className="space-y-1.5 pt-2">
            <span className="text-xs uppercase font-bold text-gray-600 flex items-center gap-1">
              <FiFileText className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
              Informe de resolución
            </span>

            <div className="bg-gray-50 p-4 rounded-xl border border-gray-200 text-sm text-gray-800 whitespace-pre-wrap leading-relaxed">
              {orden.resolucion ||
                'Sin informe de resolución registrado.'}
            </div>
          </div>

          {orden.fechaCierre && (
            <div className="text-xs text-gray-600 text-right pt-2 border-t border-gray-100">
              Cierre formal registrado el:{' '}
              {formatearFechaHoraChile(orden.fechaCierre, {}, orden.fechaCierre)}
            </div>
          )}
        </div>
      ) : (
        /* VISTA: TAREA PENDIENTE DE COMPLETAR */
        <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2">
                <FiCheckCircle className="w-5 h-5 text-blue-600" aria-hidden="true" />
                Cierre de Tarea y Rendición de Cuentas
              </h2>
              <p className="text-xs text-gray-600 mt-0.5">
                Al concluir los trabajos en terreno, confirma la resolución técnica para cambiar el estado a{' '}
                <strong>Resuelta</strong>.
              </p>
            </div>
          </div>

          {/* EVALUACIÓN DE OWNERSHIP / ACCESO AL FORMULARIO */}
          {esTecnicoAsignado && !puedeRegistrarResolucion ? (
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 space-y-3">
              <p className="text-sm text-blue-900">
                El informe de resolución solo puede registrarse
                durante la etapa de reparación y con los permisos correspondientes.
              </p>

              {orden.incidencia_id && (
                <Link
                  to={`/incidencias/${orden.incidencia_id}`}
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-blue-700 hover:bg-blue-800 text-white rounded-lg font-bold text-sm"
                >
                  Continuar intervención técnica
                  <FiExternalLink className="w-4 h-4" />
                </Link>
              )}
            </div>
          ) : puedeRegistrarResolucion ? (
            /* TÉCNICO ASIGNADO: BOTÓN PRINCIPAL HABILITADO */
            <div className="bg-gradient-to-r from-emerald-50 to-teal-50 border border-emerald-200 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-emerald-200 text-emerald-900 font-mono">
                    Técnico Asignado
                  </span>
                  <strong className="text-sm text-emerald-950">{tecnicoActual?.nombre}</strong>
                </div>
                <p className="text-xs text-emerald-800">
                  Eres el técnico designado para esta orden. Puedes ingresar al formulario finalizativo táctil para rendir cuentas de tu trabajo.
                </p>
              </div>

              <button
                type="button"
                id="btn-abrir-modal-cierre"
                onClick={() => setIsModalOpen(true)}
                className="btn-hover-emerald w-full sm:w-auto px-6 py-3.5 bg-emerald-700 hover:bg-emerald-800 active:scale-98 text-white rounded-lg font-bold text-sm shadow-md shadow-emerald-700/25 flex items-center justify-center gap-2 cursor-pointer min-h-[48px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
              >
                <FiCheckCircle className="w-5 h-5" aria-hidden="true" />
                <span>Registrar informe de resolución</span>
              </button>
            </div>
          ) : (
            /* OTRO TÉCNICO: REGLA DE NEGOCIO APLICADA - ACCESO DENEGADO */
            <div
              id="banner-acceso-denegado-ownership"
              className="bg-amber-50 border-2 border-dashed border-amber-300 rounded-xl p-4 sm:p-5 text-amber-900 space-y-3"
            >
              <div className="flex items-start gap-3">
                <FiShield className="w-6 h-6 text-amber-700 flex-shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <h3 className="font-bold text-sm text-amber-950">
                    Formulario Finalizativo No Disponible para este Perfil
                  </h3>
                  <p className="text-xs text-amber-800 leading-relaxed">
                    Esta orden fue asignada por el supervisor a <strong>{orden.tecnico_nombre}</strong>. Tu perfil activo actual es <strong>{nombrePerfilActual}</strong>. Solo el técnico responsable asignado puede abrir el formulario finalizativo y cerrar el mantenimiento.
                  </p>
                </div>
              </div>

              <div className="pt-1 flex items-center justify-between border-t border-amber-200 text-xs">
                <span className="text-amber-800 font-medium">Acceso restringido por rol y asignación</span>
                <button
                  type="button"
                  disabled
                  title="Solo el técnico asignado puede ingresar al formulario finalizativo"
                  className="px-4 py-2 bg-gray-200 text-gray-500 rounded-lg text-xs font-semibold cursor-not-allowed opacity-70"
                >
                  Confirmación Bloqueada
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* COMPONENTE MODAL DE CIERRE DE MANTENIMIENTO TÉCNICO */}
      <ModalCierreMantenimiento
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        orden={orden}
        tecnicoActual={tecnicoActual}
        onCierreExitoso={handleCierreExitoso}
      />

      {/* PREVISUALIZADOR DE EVIDENCIAS FOTOGRÁFICAS */}
      <ModalPrevisualizadorImagen
        isOpen={Boolean(imagenModal.url)}
        onClose={() => setImagenModal({ url: null, nombre: null })}
        imageUrl={imagenModal.url}
        imageName={imagenModal.nombre}
      />
    </div>
  );
};

export default DetalleOrden;