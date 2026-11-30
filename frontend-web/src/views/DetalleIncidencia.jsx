import React, { useState, useEffect, useRef } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  FiChevronRight,
  FiBox,
  FiClock,
  FiUser,
  FiCheckCircle,
  FiShield,
  FiFileText,
  FiImage,
  FiUploadCloud,
  FiMaximize2,
  FiAlertCircle,
  FiAlertTriangle,
  FiPlusCircle,
  FiRepeat,
  FiUserCheck
} from 'react-icons/fi';
import StatusBadge from '../components/StatusBadge';
import SkeletonCard from '../components/SkeletonCard';
import api from '../services/api';
import ModalCierreMantenimiento from '../components/ModalCierreMantenimiento';
import DiagnosticoTecnico from '../components/DiagnosticoTecnico';
import ModalPrevisualizadorImagen from '../components/ModalPrevisualizadorImagen';
import EvidenciaUploader from '../components/EvidenciaUploader';
import { useToast } from '../context/ToastContext';
import { getAccessToken, getUsuarioActual, hasPermission } from '../services/authService';
import {
  ESTADOS_INCIDENCIA_ID,
  TRANSICIONES_ESTADOS_RESPALDO,
  esEstadoTerminal,
  obtenerIdEstadoIncidencia,
  obtenerMetadatosAccionTransicion,
  obtenerNombreEstadoCanonico,
} from '../constants/estadosIncidencia.js';
import { formatearFechaHoraChile } from '../utils/fechaChile';

const esUuid = (valor) =>
  typeof valor === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(valor);

const normalizarPrioridadValor = (prioridad) => {
  const crudo =
    typeof prioridad === 'string'
      ? prioridad
      : prioridad?.nombre_prioridad || prioridad?.nombre || '';
  const limpio = String(crudo)
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (limpio === 'critica' || limpio === 'alta' || limpio === 'media' || limpio === 'baja') {
    return limpio;
  }
  return '';
};

const formatearPrioridadEtiqueta = (prioridad) => {
  const p = normalizarPrioridadValor(prioridad);
  if (p === 'critica') return 'Crítica';
  if (p === 'alta') return 'Alta';
  if (p === 'media') return 'Media';
  if (p === 'baja') return 'Baja';
  return 'Sin clasificar';
};

const getPriorityBadgeClass = (prioridad) => {
  const p = normalizarPrioridadValor(prioridad);
  if (p === 'critica') return 'bg-purple-100 text-purple-800 border-purple-300';
  if (p === 'alta') return 'bg-red-100 text-red-800 border-red-300';
  if (p === 'media') return 'bg-amber-100 text-amber-800 border-amber-300';
  if (p === 'baja') return 'bg-emerald-100 text-emerald-800 border-emerald-300';
  return 'bg-slate-100 text-slate-700 border-slate-300';
};

const TarjetaEvidenciaCloudinary = ({ url, nombre, onAmpliar }) => {
  const [cargando, setCargando] = useState(true);
  const [errorCarga, setErrorCarga] = useState(false);

  return (
    <div className="relative rounded-xl border border-gray-200 bg-slate-900/5 p-4 sm:p-5 flex flex-col md:flex-row items-center gap-5 transition-all">
      <div className="relative w-full sm:w-64 h-52 sm:h-44 rounded-xl overflow-hidden bg-slate-950 flex items-center justify-center border-2 border-primary/40 shadow-inner flex-shrink-0">
        {cargando && !errorCarga && (
          <div
            id="loading-evidencia-cloudinary"
            role="status"
            aria-live="polite"
            className="absolute inset-0 z-10 bg-slate-900/90 backdrop-blur-xs flex flex-col items-center justify-center p-4 text-center space-y-3"
          >
            <div className="relative flex items-center justify-center">
              <div className="absolute w-12 h-12 rounded-full bg-primary/20 animate-ping" />
              <svg
                className="animate-spin w-9 h-9 text-primary relative z-10"
                viewBox="0 0 24 24"
                fill="none"
              >
                <circle
                  className="opacity-20"
                  cx="12"
                  cy="12"
                  r="10"
                  stroke="currentColor"
                  strokeWidth="3.5"
                />
                <path
                  className="opacity-90"
                  fill="currentColor"
                  d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                />
              </svg>
            </div>
            <div className="space-y-0.5">
              <span className="text-xs font-bold text-white tracking-wide animate-pulse">
                Procesando...
              </span>
              <p className="text-[11px] text-slate-300">
                Cargando evidencia fotográfica
              </p>
            </div>
            <div className="w-3/4 bg-slate-800 rounded-full h-1.5 overflow-hidden">
              <div className="bg-gradient-to-r from-primary-500 via-primary-400 to-primary-600 h-full rounded-full animate-indeterminate" />
            </div>
          </div>
        )}

        {!errorCarga ? (
          <img
            src={url}
            alt={nombre || 'Evidencia fotográfica de la incidencia'}
            onLoad={() => setCargando(false)}
            onError={() => {
              setCargando(false);
              setErrorCarga(true);
            }}
            onClick={() => onAmpliar(url, nombre)}
            className={`w-full h-full object-cover cursor-pointer transition-all duration-500 hover:scale-105 ${
              cargando ? 'opacity-0 scale-95' : 'opacity-100 scale-100'
            }`}
          />
        ) : (
          <div className="p-4 text-center text-xs text-red-400 flex flex-col items-center gap-1.5">
            <FiAlertCircle className="w-5 h-5 text-red-400" />
            <span>No se pudo cargar la evidencia fotográfica</span>
          </div>
        )}

        {!cargando && !errorCarga && (
          <button
            type="button"
            onClick={() => onAmpliar(url, nombre)}
            title="Ampliar en tamaño completo"
            aria-label="Ampliar imagen"
            className="absolute bottom-2 right-2 p-1.5 rounded-lg bg-slate-900/80 hover:bg-slate-900 text-white shadow-md transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <FiMaximize2 className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="flex-1 space-y-2 text-center md:text-left min-w-0">
        <div className="flex items-center justify-center md:justify-start gap-2 flex-wrap">
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-primary-50 text-primary border border-primary-200">
            <FiImage className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Evidencia Fotográfica</span>
          </span>
          <span className="text-[11px] text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-lg border border-emerald-200">
            Activo Verificado
          </span>
        </div>

        <p className="text-sm font-bold text-gray-900 truncate" title={nombre || 'evidencia_reportante.webp'}>
          {nombre || 'evidencia_reportante.webp'}
        </p>

        <p className="text-xs text-gray-600 leading-relaxed">
          Esta prueba fotográfica fue provista por el usuario reportante al momento de registrar la falla en el sistema. Puedes visualizarla en alta resolución para inspección técnica.
        </p>

        <div className="pt-1 flex items-center justify-center md:justify-start gap-3">
          <button
            type="button"
            onClick={() => onAmpliar(url, nombre)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold text-white bg-primary hover:bg-primary-hover active:scale-95 transition-all shadow-md hover:shadow-lg cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <FiMaximize2 className="w-3.5 h-3.5" />
            <span>Ver en Alta Resolución</span>
          </button>
        </div>
      </div>
    </div>
  );
};

const DetalleIncidencia = () => {
  const { idIncidencia } = useParams();
  const { showToast } = useToast();
  const [incidencia, setIncidencia] = useState(null);
  const [historialEstados, setHistorialEstados] = useState([]);
  const [transicionesCatalogo, setTransicionesCatalogo] = useState(
    TRANSICIONES_ESTADOS_RESPALDO,
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [actualizandoPrioridad, setActualizandoPrioridad] = useState(false);
  const [comentarioClasificacion, setComentarioClasificacion] = useState('');
  const [transicionPendiente, setTransicionPendiente] = useState(null);
  const [comentarioTransicion, setComentarioTransicion] = useState('');
  const [ejecutandoTransicion, setEjecutandoTransicion] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [mostrarSubidorNuevo, setMostrarSubidorNuevo] = useState(false);
  const [imagenModal, setImagenModal] = useState({ url: null, nombre: null });
  const montadoRef = useRef(true);

  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
    };
  }, []);

  const usuarioSesion = getUsuarioActual();
  const rolUsuarioRaw =
    (typeof usuarioSesion?.rol === 'object' && usuarioSesion?.rol !== null
      ? usuarioSesion.rol.nombre_rol || usuarioSesion.rol.nombre || ''
      : usuarioSesion?.rol) ||
    (typeof usuarioSesion?.role === 'object' && usuarioSesion?.role !== null
      ? usuarioSesion.role.nombre_rol || usuarioSesion.role.nombre || ''
      : usuarioSesion?.role) ||
    usuarioSesion?.nombre_rol ||
    '';
  const rolUsuarioNorm = String(rolUsuarioRaw)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
  const esRolTecnico = rolUsuarioNorm === 'TECNICO';
  const nombreSesionCompleto =
    `${usuarioSesion?.nombre || ''} ${usuarioSesion?.apellido || ''}`.trim() ||
    usuarioSesion?.nombre ||
    null;
  const puedeClasificar = hasPermission('incidencias:clasificar_prioridad');
  const puedeAsignar = hasPermission('ordenes:asignar');
  const puedeResolver = hasPermission('incidencias:resolver');
  const puedeDiagnosticar = hasPermission('ordenes:diagnosticar');
  const puedeSubirEvidencia = hasPermission('evidencias:subir');

  const cargarIncidencia = async () => {
    if (!getAccessToken()) {
      return;
    }
    try {
      setLoading(true);
      const [response, historialResp, transicionesResp] = await Promise.all([
        api.get(`/incidencias/${idIncidencia}`),
        api
          .get(`/incidencias/${idIncidencia}/historial`, {
            skipGlobalErrorHandler: true,
          })
          .catch(() => null),
        api
          .get('/estados-incidencia/transiciones', {
            skipGlobalErrorHandler: true,
          })
          .catch(() => null),
      ]);

      if (Array.isArray(historialResp?.data)) {
        setHistorialEstados(historialResp.data);
      }
      if (Array.isArray(transicionesResp?.data) && transicionesResp.data.length > 0) {
        setTransicionesCatalogo(transicionesResp.data);
      }

      if (response.data) {
        const apiData = response.data;
        const activoEmbebido = apiData.activo || null;

        let nombreActivo =
          apiData.nombre_activo ||
          activoEmbebido?.nombre_activo ||
          activoEmbebido?.nombre ||
          null;
        let codigoQrActivo =
          apiData.codigo_qr_activo ||
          activoEmbebido?.codigo_qr ||
          activoEmbebido?.codigoQr ||
          null;
        let numeroSerieActivo =
          apiData.numero_serie ||
          apiData.numero_serie_activo ||
          apiData.sn ||
          activoEmbebido?.numero_serie ||
          activoEmbebido?.numeroSerie ||
          activoEmbebido?.sn ||
          null;

        // Resolver datos completos del activo antes de renderizar para evitar parpadeo y asegurar S/N
        let activoNoEncontrado = false;
        if (apiData.id_activo && (!nombreActivo || !numeroSerieActivo)) {
          try {
            const activoResp = await api.get(`/activos/${apiData.id_activo}`, {
              skipGlobalErrorHandler: true,
            });
            const activoData = activoResp.data?.datos || activoResp.data;
            if (activoData) {
              nombreActivo =
                nombreActivo ||
                activoData.nombre_activo ||
                activoData.nombre ||
                null;
              codigoQrActivo =
                codigoQrActivo ||
                activoData.codigo_qr ||
                activoData.codigoQr ||
                null;
              numeroSerieActivo =
                numeroSerieActivo ||
                activoData.numero_serie ||
                activoData.numeroSerie ||
                activoData.sn ||
                null;
            }
          } catch (errActivo) {
            if (errActivo?.response?.status === 404) {
              activoNoEncontrado = true;
            }
            // Si el activo no existe o no responde, se mantienen los campos recibidos desde la incidencia
          }
        }

        const ordenAsociada = apiData.orden_trabajo || apiData.ordenes_trabajo?.[0] || null;
        const idTecnicoApi =
          apiData.id_tecnico_asignado ||
          apiData.id_tecnico ||
          ordenAsociada?.id_tecnico ||
          null;

        const idUsuarioSesion =
          usuarioSesion?.id_usuario || usuarioSesion?.id || usuarioSesion?.userId || null;
        const nombreSesionCompleto =
          `${usuarioSesion?.nombre || ''} ${usuarioSesion?.apellido || ''}`.trim() ||
          usuarioSesion?.nombre ||
          null;
        const esMiAsignacion = Boolean(
          idUsuarioSesion &&
          idTecnicoApi &&
          String(idTecnicoApi).toLowerCase() === String(idUsuarioSesion).toLowerCase()
        );

        let nombreTecnicoApi =
          apiData.nombre_tecnico ||
          ordenAsociada?.nombre_tecnico ||
          apiData.tecnico_asignado ||
          null;

        // Principio de Ownership: si la incidencia pertenece al técnico en sesión, proyectar su nombre real
        if ((!nombreTecnicoApi || esUuid(nombreTecnicoApi)) && esMiAsignacion && nombreSesionCompleto) {
          nombreTecnicoApi = nombreSesionCompleto;
        } else if (esUuid(nombreTecnicoApi)) {
          nombreTecnicoApi = `ID ${nombreTecnicoApi.substring(0, 8)}`;
        }

        // Si el activo no vino enriquecido o es un UUID, resolverlo puntualmente por su ID/QR
        // (evitando una segunda llamada redundante si GET /activos/:uuid ya devolvió 404)
        if (
          (!nombreActivo || esUuid(nombreActivo)) &&
          apiData.id_activo &&
          !(activoNoEncontrado && esUuid(apiData.id_activo))
        ) {
          try {
            const activoResp = await api.get(
              `/activos/validar-qr?codigoQr=${encodeURIComponent(apiData.id_activo)}`,
              { skipGlobalErrorHandler: true },
            );
            if (activoResp.data?.valido && activoResp.data?.activo) {
              activoNoEncontrado = false;
              nombreActivo = activoResp.data.activo.nombre || nombreActivo;
              codigoQrActivo =
                activoResp.data.activo.codigoQr ||
                activoResp.data.activo.codigo_qr ||
                codigoQrActivo;
            }
          } catch (errQr) {
            if (errQr?.response?.status === 404) {
              activoNoEncontrado = true;
            }
            // Silencioso ante fallo de resolución secundaria
          }
        }

        const diagnosticoApi =
          apiData.diagnostico_tecnico ||
          ordenAsociada?.diagnostico_tecnico ||
          null;

        const historialApi = Array.isArray(historialResp?.data)
          ? historialResp.data
          : [];

        const ultimaResolucion = [...historialApi]
          .reverse()
          .find(
            (evento) =>
              obtenerIdEstadoIncidencia(evento.estado) ===
              ESTADOS_INCIDENCIA_ID.RESUELTA,
          );

        const resolucionApi = ultimaResolucion?.comentario || null;


        const historialAsignacionesProcesado = (
          Array.isArray(apiData.historial_asignaciones)
            ? apiData.historial_asignaciones
            : []
        ).map((item) => {
          const esMiItem =
            idUsuarioSesion &&
            item.id_tecnico &&
            String(item.id_tecnico).toLowerCase() === String(idUsuarioSesion).toLowerCase();
          const nombreItem =
            item.nombre_tecnico && !esUuid(item.nombre_tecnico)
              ? item.nombre_tecnico
              : esMiItem && nombreSesionCompleto
              ? nombreSesionCompleto
              : item.nombre_tecnico || null;
          return {
            ...item,
            nombre_tecnico: nombreItem,
          };
        });

        setIncidencia({
          id: apiData.id_incidencia || idIncidencia,
          id_orden:
            apiData.id_orden ||
            ordenAsociada?.id_orden ||
            null,
          id_tecnico: idTecnicoApi,
          id_tecnico_asignado: idTecnicoApi,
          orden_trabajo: ordenAsociada,
          ordenes_trabajo: Array.isArray(apiData.ordenes_trabajo) ? apiData.ordenes_trabajo : [],
          historial_asignaciones: historialAsignacionesProcesado,
          titulo: apiData.titulo,
          descripcion: apiData.descripcion,
          id_activo: apiData.id_activo,
          nombre_activo: nombreActivo,
          codigo_qr_activo: codigoQrActivo,
          numero_serie_activo: numeroSerieActivo,
          activo_no_encontrado: activoNoEncontrado && !nombreActivo,
          id_reportante: apiData.id_reportante || null,
          nombre_reportante: apiData.nombre_reportante || null,
          prioridad: apiData.prioridad ?? null,
          prioridad_relativa: apiData.prioridad_relativa ?? null,
          id_estado: obtenerIdEstadoIncidencia(apiData.estado),
          estado: obtenerNombreEstadoCanonico(apiData.estado),
          fecha_creacion: apiData.fecha_creacion || null,
          fecha_asignacion:
            apiData.fecha_asignacion ||
            ordenAsociada?.fecha_creacion ||
            null,
          asignado: nombreTecnicoApi,
          diagnostico_tecnico: diagnosticoApi,
          resolucion: resolucionApi,
          fechaCierre: ordenAsociada?.fecha_cierre || null,
          evidencias: Array.isArray(apiData.evidencias) ? apiData.evidencias : [],
        });
      }
    } catch (err) {
      const sesionCerradaOCancelada =
        !montadoRef.current ||
        !getAccessToken() ||
        err?.response?.status === 401 ||
        err?.code === 'ERR_CANCELED' ||
        err?.name === 'CanceledError';
      if (sesionCerradaOCancelada) {
        return;
      }
      setError(err);
      showToast('Error al conectar con la base de datos de incidencias', 'error');
    } finally {
      if (montadoRef.current) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    void cargarIncidencia();
  }, [idIncidencia]);

  const handleCambiarPrioridad = async (nuevaPrioridad) => {
    try {
      setActualizandoPrioridad(true);
      const payloadClasificacion = {
        prioridad: nuevaPrioridad,
        ...(comentarioClasificacion.trim()
          ? { comentario: comentarioClasificacion.trim() }
          : {}),
      };
      const respuesta = await api.patch(
        `/incidencias/${idIncidencia}/clasificacion`,
        payloadClasificacion,
      );
      setComentarioClasificacion('');
      setIncidencia((prev) => ({
        ...prev,
        prioridad: respuesta?.data?.prioridad || nuevaPrioridad,
        ...(respuesta?.data?.estado
          ? {
              id_estado: obtenerIdEstadoIncidencia(respuesta.data.estado),
              estado: obtenerNombreEstadoCanonico(respuesta.data.estado),
            }
          : {}),
      }));
      showToast(`Prioridad actualizada a ${nuevaPrioridad} correctamente`, 'success');
      void cargarIncidencia();
    } catch (err) {
      showToast(
        err.response?.data?.mensaje || err.response?.data?.message || 'Error al clasificar prioridad',
        'error'
      );
    } finally {
      setActualizandoPrioridad(false);
    }
  };

  const ejecutarTransicionEstado = async (transicion, comentarioIngresado = '') => {
    const comentarioLimpio = comentarioIngresado.trim();
    if (transicion.requiere_comentario && !comentarioLimpio) {
      showToast('Esta transición requiere un comentario obligatorio.', 'error');
      return;
    }

    try {
      setEjecutandoTransicion(true);
      await api.patch(`/incidencias/${idIncidencia}/estado`, {
        id_estado: transicion.id_estado_destino,
        ...(comentarioLimpio ? { comentario: comentarioLimpio } : {}),
      });
      setTransicionPendiente(null);
      setComentarioTransicion('');
      const nombreDestino = obtenerNombreEstadoCanonico(transicion.id_estado_destino);
      showToast(`Estado actualizado a "${nombreDestino}" correctamente`, 'success');
      void cargarIncidencia();
    } catch (err) {
      const detalleError =
        err.response?.data?.mensaje ||
        err.response?.data?.message ||
        'No fue posible actualizar el estado de la incidencia';
      showToast(
        Array.isArray(detalleError) ? detalleError.join(', ') : detalleError,
        'error',
      );
    } finally {
      setEjecutandoTransicion(false);
    }
  };

  const handleCierreExitoso = (datosActualizados) => {
    setIncidencia((prev) => ({
      ...prev,
      id_estado: datosActualizados?.id_estado ?? ESTADOS_INCIDENCIA_ID.RESUELTA,
      estado: datosActualizados?.estado || 'Resuelta',
      resolucion: datosActualizados?.resolucion || prev?.resolucion,
      fechaCierre: datosActualizados?.fechaCierre ?? prev?.fechaCierre ?? null,
    }));
    void cargarIncidencia();
  };

  const MAX_EVIDENCIAS = 5;

  const handleEvidenciaSubidaDesdeDetalle = async (evidenciaPayload) => {
    const idUsuarioActual =
      usuarioSesion?.id_usuario || usuarioSesion?.id || usuarioSesion?.userId || null;
    const idTecnicoActualIncidencia =
      incidencia?.id_tecnico_asignado ||
      incidencia?.id_tecnico ||
      incidencia?.orden_trabajo?.id_tecnico ||
      incidencia?.ordenes_trabajo?.[0]?.id_tecnico ||
      null;
    const asignadaAlTecnicoActual = Boolean(
      idUsuarioActual &&
        idTecnicoActualIncidencia &&
        String(idTecnicoActualIncidencia).toLowerCase() === String(idUsuarioActual).toLowerCase()
    );
    const idReportanteIncidencia = incidencia?.id_reportante || incidencia?.reportante_id || null;
    const reportadaPorUsuarioActual = Boolean(
      idUsuarioActual &&
        idReportanteIncidencia &&
        String(idReportanteIncidencia).toLowerCase() === String(idUsuarioActual).toLowerCase()
    );

    if (!asignadaAlTecnicoActual && !reportadaPorUsuarioActual) {
      showToast(
        'Acceso denegado: Solo el reportante de esta incidencia o el técnico asignado puede añadir evidencias fotográficas.',
        'error'
      );
      setMostrarSubidorNuevo(false);
      return;
    }

    const cantidadActual = Array.isArray(incidencia?.evidencias) ? incidencia.evidencias.length : 0;
    if (cantidadActual >= MAX_EVIDENCIAS) {
      showToast(`Esta incidencia ya alcanzó el máximo de ${MAX_EVIDENCIAS} evidencias.`, 'warning');
      setMostrarSubidorNuevo(false);
      return;
    }

    try {
      let urlSubida = null;
      const file = evidenciaPayload?.file;

      if (file) {
        const formData = new FormData();
        formData.append('file', file);
        formData.append('id_tipo_evidencia', '1');

        const uploadResp = await api.post(`/incidencias/${idIncidencia}/evidencias`, formData);
        urlSubida = uploadResp.data?.url_cloudinary || uploadResp.data?.url_evidencia;
      } else {
        const urlParam =
          typeof evidenciaPayload === 'string'
            ? evidenciaPayload
            : evidenciaPayload?.cloudinaryResult?.url || null;

        if (urlParam) {
          const uploadResp = await api.post(`/incidencias/${idIncidencia}/evidencias`, {
            id_tipo_evidencia: 1,
            url_evidencia: urlParam,
          });
          urlSubida = uploadResp.data?.url_cloudinary || uploadResp.data?.url_evidencia;
        }
      }

      if (!urlSubida) {
        throw new Error('El servidor no devolvió una URL persistida para la evidencia.');
      }

      setIncidencia((prev) => ({
        ...prev,
        evidencias: [...(prev.evidencias || []), urlSubida],
      }));
      showToast('Evidencia fotográfica guardada exitosamente', 'success');
    } catch (err) {
      const msg =
        err.response?.data?.mensaje ||
        err.response?.data?.message ||
        err.message ||
        'Error al guardar la evidencia fotográfica.';
      showToast(msg, 'error');
      throw err;
    } finally {
      setMostrarSubidorNuevo(false);
    }
  };

  const handleAbrirPrevisualizador = (url, nombre) => {
    setImagenModal({ url, nombre });
  };

  if (loading) {
    return (
      <SkeletonCard
        tipo="detalle"
        etiquetaCarga="Cargando detalles de la incidencia..."
      />
    );
  }

  if (error || !incidencia) {
    return <div role="alert" className="p-8 text-center text-red-700 font-medium">Error al cargar la incidencia.</div>;
  }

  const idEstadoActual =
    incidencia.id_estado ?? obtenerIdEstadoIncidencia(incidencia.estado);
  const estaResuelta = idEstadoActual === ESTADOS_INCIDENCIA_ID.RESUELTA;
  const estaVerificada = idEstadoActual === ESTADOS_INCIDENCIA_ID.VERIFICADA;
  const estaCerradaDefinitiva = esEstadoTerminal(idEstadoActual);
  const estaBloqueadaAsignacion =
    estaResuelta || estaVerificada || estaCerradaDefinitiva;

  const idUsuarioSesion =
    usuarioSesion?.id_usuario ||
    usuarioSesion?.id ||
    usuarioSesion?.userId ||
    usuarioSesion?.sub ||
    null;
  const nombreUsuarioSesion = `${usuarioSesion?.nombre || ''} ${usuarioSesion?.apellido || ''}`
    .trim()
    .toLowerCase();

  const nombreAsignado = (incidencia.asignado || '').trim().toLowerCase();
  const idTecnicoVigente =
    incidencia.id_tecnico_asignado ||
    incidencia.id_tecnico ||
    incidencia.orden_trabajo?.id_tecnico ||
    incidencia.ordenes_trabajo?.[0]?.id_tecnico ||
    null;

  const coincidePorIdTecnico = Boolean(
    idUsuarioSesion &&
      idTecnicoVigente &&
      String(idTecnicoVigente).toLowerCase() === String(idUsuarioSesion).toLowerCase()
  );
  const coincidePorNombreSesion =
    Boolean(nombreAsignado) &&
    Boolean(nombreUsuarioSesion) &&
    (nombreAsignado === nombreUsuarioSesion ||
      nombreAsignado.includes(nombreUsuarioSesion) ||
      nombreUsuarioSesion.includes(nombreAsignado));

  const esTecnicoAsignado = Boolean(
    idTecnicoVigente && (idUsuarioSesion ? coincidePorIdTecnico : coincidePorNombreSesion)
  );

  // Filtra las transiciones PATCH /estado habilitadas para el estado actual según PBAC (y ownership técnico).
  const transicionesDisponiblesPatch = transicionesCatalogo.filter((transicion) => {
    if (Number(transicion.id_estado_origen) !== Number(idEstadoActual)) {
      return false;
    }
    if (
      transicion.id_estado_destino === ESTADOS_INCIDENCIA_ID.CLASIFICADA ||
      transicion.id_estado_destino === ESTADOS_INCIDENCIA_ID.ASIGNADA
    ) {
      return false;
    }
    const permisosRequeridos = Array.isArray(transicion.permisos_requeridos)
      ? transicion.permisos_requeridos
      : [];
    const cumplePbac =
      permisosRequeridos.length > 0
        ? permisosRequeridos.every((permiso) => hasPermission(permiso))
        : Array.isArray(transicion.roles_permitidos) &&
          transicion.roles_permitidos.includes(rolUsuarioNorm);

    if (!cumplePbac) {
      return false;
    }

    const esTransicionTecnico =
      Array.isArray(transicion.roles_permitidos) &&
      transicion.roles_permitidos.includes('TECNICO');

    if (esTransicionTecnico && !esTecnicoAsignado) {
      return false;
    }

    return true;
  });

  const esTecnicoBloqueadoPorOwnership =
    esRolTecnico &&
    !esTecnicoAsignado &&
    [
      ESTADOS_INCIDENCIA_ID.ASIGNADA,
      ESTADOS_INCIDENCIA_ID.EN_DIAGNOSTICO,
      ESTADOS_INCIDENCIA_ID.EN_REPARACION,
    ].includes(idEstadoActual);

  const idReportanteActual = incidencia?.id_reportante || incidencia?.reportante_id || null;
  const esReportantePropio = Boolean(
    idUsuarioSesion &&
      idReportanteActual &&
      String(idReportanteActual).toLowerCase() === String(idUsuarioSesion).toLowerCase()
  );

  const puedeSubirEvidenciaEnIncidencia =
    puedeSubirEvidencia &&
    (esTecnicoAsignado || esReportantePropio) &&
    !estaCerradaDefinitiva;

  const evidencias = Array.isArray(incidencia.evidencias) ? incidencia.evidencias : [];
  const historialAsignaciones = Array.isArray(incidencia.historial_asignaciones)
    ? incidencia.historial_asignaciones
    : [];

  // TAL-135 (adaptado al flujo de 8 estados): recuperar el motivo de cierre registrado en
  // HISTORIAL_ESTADOS para que el reportante siempre pueda leer la justificación cuando el
  // supervisor cierra la incidencia sin intervención técnica (1 -> 8 / 2 -> 8) o tras verificación.
  const eventoCierreHistorial = [...historialEstados]
    .reverse()
    .find(
      (ev) =>
        Number(ev?.estado?.id_estado ?? ev?.id_estado) === ESTADOS_INCIDENCIA_ID.CERRADA ||
        String(ev?.estado?.nombre_estado || '').trim().toLowerCase() === 'cerrada',
    );
  const comentarioCierre = eventoCierreHistorial?.comentario?.trim() || null;
  const responsableCierre = eventoCierreHistorial?.usuario_cambio
    ? `${eventoCierreHistorial.usuario_cambio.nombre || ''} ${eventoCierreHistorial.usuario_cambio.apellido || ''}`.trim() ||
      eventoCierreHistorial.usuario_cambio.correo ||
      null
    : null;
  const diagnosticoTecnicoResuelto =
    incidencia.resolucion ||
    incidencia.diagnostico_tecnico ||
    incidencia.orden_trabajo?.diagnostico_tecnico ||
    null;
  const esCierreSinIntervencionTecnica =
    estaCerradaDefinitiva && !diagnosticoTecnicoResuelto && historialAsignaciones.length === 0;

  return (
    <div className="max-w-4xl mx-auto space-y-6 animate-fade-in">
      <nav aria-label="Ruta de navegación" className="flex items-center gap-2 text-sm text-gray-600">
        <Link to="/dashboard" className="hover:text-blue-700 transition-colors rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Inicio</Link>
        <FiChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
        <Link to="/incidencias" className="hover:text-blue-700 transition-colors rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Incidencias</Link>
        <FiChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
        <span className="font-semibold text-gray-900" aria-current="page">Incidencia {incidencia.id}</span>
      </nav>

      {/* Información principal de la incidencia */}
      <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-4 border-b border-gray-100">
          <div>
            <h2 className="text-xl font-bold text-gray-900">{incidencia.titulo}</h2>
            <p className="text-xs text-gray-600 font-mono mt-0.5">ID: {incidencia.id}</p>
          </div>
          <div className="flex flex-col items-start md:items-end gap-1.5">
            <StatusBadge status={incidencia.estado} />
            <span className="text-xs text-gray-600 flex items-center gap-1 mt-1 font-mono">
              <FiClock className="w-3.5 h-3.5" aria-hidden="true" /> Creada: {formatearFechaHoraChile(incidencia.fecha_creacion, {}, 'Sin fecha')}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <h3 className="text-xs uppercase tracking-wider text-gray-600 font-semibold mb-1">Activo Afectado</h3>
            <div className="flex items-start gap-2 text-gray-800 font-medium">
              <FiBox className="w-4 h-4 text-orange-600 flex-shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-0.5 min-w-0">
                <span className="block">
                  {incidencia.nombre_activo
                    ? `${incidencia.nombre_activo}${incidencia.codigo_qr_activo ? ` (${incidencia.codigo_qr_activo})` : ''}`
                    : incidencia.codigo_qr_activo || (incidencia.id_activo ? (esUuid(incidencia.id_activo) ? `ID ${incidencia.id_activo.substring(0, 8)}` : incidencia.id_activo) : 'Sin activo asociado')}
                </span>
                {incidencia.numero_serie_activo && (
                  <span className="inline-block text-xs font-mono text-gray-700 bg-gray-100 px-2 py-0.5 rounded border border-gray-200">
                    S/N: {incidencia.numero_serie_activo}
                  </span>
                )}
                {incidencia.activo_no_encontrado && (
                  <span className="inline-block text-[11px] font-medium text-amber-800 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                    No encontrado en el inventario actual
                  </span>
                )}
              </div>
            </div>
          </div>
          <div>
            <h3 className="text-xs uppercase tracking-wider text-gray-600 font-semibold mb-1">Técnico Asignado</h3>
            <div className="flex items-center justify-between gap-2 text-gray-800 font-medium">
              <div className="flex items-center gap-2">
                <FiUser className="w-4 h-4 text-blue-600" aria-hidden="true" />
                <span>
                  {esTecnicoAsignado && nombreSesionCompleto
                    ? nombreSesionCompleto
                    : (esUuid(incidencia.asignado)
                        ? `ID ${incidencia.asignado.substring(0, 8)}`
                        : incidencia.asignado || 'Sin asignar')}
                </span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {incidencia.id_orden && (puedeResolver || puedeAsignar) && (
                  <Link
                    to={`/ordenes/${encodeURIComponent(incidencia.id_orden)}`}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    title="Abrir detalle de la Orden de Trabajo"
                  >
                    <FiFileText className="w-3.5 h-3.5" aria-hidden="true" /> Orden
                  </Link>
                )}
                {puedeAsignar && !estaBloqueadaAsignacion && (
                  <Link
                    to={`/incidencias/asignar?incidenciaId=${incidencia.id}`}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-primary-50 text-primary border border-primary-200 hover:bg-primary-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    {incidencia.asignado ? (
                      <>
                        <FiRepeat className="w-3.5 h-3.5" aria-hidden="true" /> Reasignar
                      </>
                    ) : (
                      <>
                        <FiUserCheck className="w-3.5 h-3.5" aria-hidden="true" /> Asignar
                      </>
                    )}
                  </Link>
                )}
              </div>
            </div>
          </div>
          <div>
            <h3 className="text-xs uppercase tracking-wider text-gray-600 font-semibold mb-1">Prioridad (Clasificación)</h3>
            <div className="space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border uppercase ${getPriorityBadgeClass(incidencia.prioridad)}`}>
                  {formatearPrioridadEtiqueta(incidencia.prioridad)}
                </span>
                {puedeClasificar && !estaCerradaDefinitiva && (
                  <select
                    aria-label="Clasificar prioridad de la incidencia"
                    disabled={actualizandoPrioridad}
                    value={normalizarPrioridadValor(incidencia.prioridad)}
                    onChange={(e) => {
                      if (e.target.value) void handleCambiarPrioridad(e.target.value);
                    }}
                    className="text-xs border border-gray-300 rounded-lg px-2 py-1 bg-white text-gray-700 font-medium focus:ring-2 focus:ring-primary focus:outline-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary cursor-pointer"
                    title="Clasificar Prioridad (Solo Supervisor)"
                  >
                    <option value="" disabled>Seleccionar prioridad...</option>
                    <option value="baja">Baja</option>
                    <option value="media">Media</option>
                    <option value="alta">Alta</option>
                    <option value="critica">Crítica</option>
                  </select>
                )}
              </div>
              {puedeClasificar && idEstadoActual === ESTADOS_INCIDENCIA_ID.PENDIENTE_REVISION && (
                <input
                  type="text"
                  value={comentarioClasificacion}
                  onChange={(evento) => setComentarioClasificacion(evento.target.value)}
                  maxLength={500}
                  placeholder="Comentario opcional al clasificar..."
                  aria-label="Comentario opcional de clasificación"
                  className="w-full text-xs border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white text-gray-700 focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none"
                />
              )}
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <h3 className="text-xs uppercase tracking-wider text-gray-600 font-semibold">Descripción del problema</h3>
          <p className="text-sm text-gray-700 bg-gray-50 p-4 rounded-xl border border-gray-100 whitespace-pre-wrap leading-relaxed">
            {incidencia.descripcion}
          </p>
        </div>

        {/* Historial de Asignaciones / Órdenes de Trabajo */}
        {historialAsignaciones.length > 0 && (
          <div className="pt-3 border-t border-gray-100 space-y-2">
            <h3 className="text-xs uppercase tracking-wider text-gray-600 font-semibold">
              Trazabilidad de Asignaciones ({historialAsignaciones.length})
            </h3>
            <div className="space-y-2">
              {historialAsignaciones.map((item) => (
                <div
                  key={item.id_orden}
                  className={`p-3 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                    item.vigente
                      ? 'bg-emerald-50/60 border-emerald-200 text-emerald-950'
                      : 'bg-gray-50 border-gray-200 text-gray-600'
                  }`}
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold">
                        {item.nombre_tecnico || (item.id_tecnico ? `ID ${item.id_tecnico.substring(0, 8)}` : 'Técnico')}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          item.vigente
                            ? 'bg-emerald-200 text-emerald-900'
                            : 'bg-gray-200 text-gray-700'
                        }`}
                      >
                        {item.vigente ? 'Vigente' : 'Histórica'}
                      </span>
                    </div>
                    {item.diagnostico_tecnico && (
                      <p className="text-[11px] opacity-90">{item.diagnostico_tecnico}</p>
                    )}
                  </div>
                  <span className="font-mono text-[11px] opacity-80">
                    {formatearFechaHoraChile(item.fecha_creacion, {}, '')}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Sección de Evidencia Fotográfica y Cloudinary (máximo 5 fotos) */}
      <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-5 sm:p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 border-b border-gray-100 pb-4">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-bold text-lg text-gray-900">Evidencia Fotográfica</h2>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-gray-100 text-gray-700 border border-gray-200 font-mono">
                {evidencias.length}/{MAX_EVIDENCIAS} fotos
              </span>
            </div>
            <p className="text-xs text-gray-600 mt-0.5">
              Imágenes adjuntadas para respaldo del fallo (máximo {MAX_EVIDENCIAS} fotos por incidencia).
            </p>
          </div>
          {/* El botón de agregar foto se oculta si no corresponde o al alcanzar 5 evidencias */}
          {puedeSubirEvidenciaEnIncidencia && evidencias.length < MAX_EVIDENCIAS && !mostrarSubidorNuevo && (
            <button
              type="button"
              onClick={() => setMostrarSubidorNuevo(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-primary bg-primary-50 hover:bg-primary-100 border border-primary-200 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <FiPlusCircle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Agregar Foto</span>
            </button>
          )}
        </div>

        {puedeSubirEvidencia && !estaCerradaDefinitiva && !esTecnicoAsignado && !esReportantePropio && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            Solo el reportante que creó esta incidencia o el técnico asignado puede añadir evidencias fotográficas.
          </p>
        )}

        {puedeSubirEvidenciaEnIncidencia && evidencias.length < MAX_EVIDENCIAS && mostrarSubidorNuevo && (
          <div className="bg-slate-50 border border-primary-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-primary">Subir nueva evidencia para esta incidencia:</span>
              <button
                type="button"
                onClick={() => setMostrarSubidorNuevo(false)}
                className="text-xs text-gray-600 hover:text-gray-900 rounded px-1.5 py-0.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Cancelar
              </button>
            </div>
            <EvidenciaUploader
              onFileLoaded={handleEvidenciaSubidaDesdeDetalle}
              label=""
            />
          </div>
        )}

        {evidencias.length > 0 ? (
          <div className="space-y-4">
            {evidencias.map((evItem, idx) => {
              const urlResuelta =
                typeof evItem === 'string'
                  ? evItem
                  : evItem?.url_cloudinary || evItem?.url_evidencia || evItem?.url || '';
              const nombreResuelto =
                incidencia.imagenAdjuntaNombre ||
                (typeof evItem === 'object' && evItem?.tipo?.nombre_tipo
                  ? `evidencia_${evItem.tipo.nombre_tipo.toLowerCase()}_${idx + 1}.webp`
                  : `Incidencia: ${incidencia.id}${evidencias.length > 1 ? ` (Foto ${idx + 1})` : ''}`);
              return (
                <TarjetaEvidenciaCloudinary
                  key={evItem?.id_evidencia || idx}
                  url={urlResuelta}
                  nombre={nombreResuelto}
                  onAmpliar={handleAbrirPrevisualizador}
                />
              );
            })}
          </div>
        ) : !mostrarSubidorNuevo ? (
          <div className="p-8 text-center bg-gray-50/60 rounded-xl border-2 border-dashed border-gray-200 space-y-2">
            <FiImage className="w-10 h-10 text-gray-300 mx-auto" />
            <p className="text-sm font-medium text-gray-700">Sin evidencias fotográficas adjuntas</p>
            <p className="text-xs text-gray-500 max-w-sm mx-auto">
              {puedeSubirEvidenciaEnIncidencia
                ? 'Esta incidencia no incluyó fotos al momento de ser creada. Puedes adjuntar una prueba ahora.'
                : 'Esta incidencia no cuenta con evidencias fotográficas adjuntas.'}
            </p>
            {puedeSubirEvidenciaEnIncidencia && (
              <button
                type="button"
                onClick={() => setMostrarSubidorNuevo(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 mt-2 bg-primary hover:bg-primary-hover text-white rounded-lg text-xs font-bold transition-all shadow-sm cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                <FiUploadCloud className="w-4 h-4" aria-hidden="true" />
                <span>Subir Evidencia</span>
              </button>
            )}
          </div>
        ) : null}
      </div>

      {(estaResuelta || estaVerificada || estaCerradaDefinitiva) && (
        <div
          className={`bg-white rounded-2xl shadow-sm border p-5 sm:p-6 space-y-4 ${
            esCierreSinIntervencionTecnica ? 'border-amber-200' : 'border-emerald-200'
          }`}
        >
          <div
            className={`flex items-center justify-between border-b pb-3 ${
              esCierreSinIntervencionTecnica ? 'border-amber-100' : 'border-emerald-100'
            }`}
          >
            <div className="flex items-center gap-2.5">
              {esCierreSinIntervencionTecnica ? (
                <FiAlertTriangle className="w-6 h-6 text-amber-600" aria-hidden="true" />
              ) : (
                <FiCheckCircle className="w-6 h-6 text-emerald-600" aria-hidden="true" />
              )}
              <div>
                <h2
                  className={`font-bold text-lg ${
                    esCierreSinIntervencionTecnica ? 'text-amber-950' : 'text-emerald-950'
                  }`}
                >
                  {esCierreSinIntervencionTecnica
                    ? 'Incidencia Cerrada sin Intervención Técnica'
                    : estaCerradaDefinitiva
                      ? 'Incidencia Cerrada'
                      : estaVerificada
                        ? 'Incidencia Verificada'
                        : 'Incidencia Resuelta'}
                </h2>
                {esCierreSinIntervencionTecnica && eventoCierreHistorial?.fecha_creacion && (
                  <p className="text-xs text-amber-800 mt-0.5">
                    {responsableCierre ? `Cerrada por ${responsableCierre} · ` : ''}
                    {formatearFechaHoraChile(eventoCierreHistorial.fecha_creacion, {}, '')}
                  </p>
                )}
              </div>
            </div>
            <StatusBadge status={incidencia.estado} />
          </div>

          {esCierreSinIntervencionTecnica ? (
            <div className="space-y-1">
              <span className="text-xs uppercase font-bold text-amber-900 flex items-center gap-1">
                <FiFileText className="w-3.5 h-3.5 text-amber-700" aria-hidden="true" />
                Motivo de cierre registrado por supervisión
              </span>

              <div className="bg-amber-50/70 p-3.5 rounded-xl border border-amber-200 text-sm text-amber-950 whitespace-pre-wrap">
                {comentarioCierre ||
                  'Incidencia cerrada directamente por supervisión sin observación adicional registrada.'}
              </div>
            </div>
          ) : (
            <>
              <div className="space-y-1">
                <span className="text-xs uppercase font-bold text-gray-600 flex items-center gap-1">
                  <FiFileText className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
                  Diagnóstico técnico
                </span>

                <div className="bg-gray-50 p-3.5 rounded-xl border border-gray-200 text-sm text-gray-800 whitespace-pre-wrap">
                  {incidencia.diagnostico_tecnico ||
                    'Sin diagnóstico registrado.'}
                </div>
              </div>

              <div className="space-y-1">
                <span className="text-xs uppercase font-bold text-gray-600 flex items-center gap-1">
                  <FiFileText className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                  Informe de resolución
                </span>

                <div className="bg-gray-50 p-3.5 rounded-xl border border-gray-200 text-sm text-gray-800 whitespace-pre-wrap">
                  {incidencia.resolucion ||
                    'Sin informe de resolución registrado.'}
                </div>
              </div>

              {estaCerradaDefinitiva && comentarioCierre && (
                <div className="space-y-1">
                  <span className="text-xs uppercase font-bold text-gray-600 flex items-center gap-1">
                    <FiFileText className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                    Observación de cierre
                    {responsableCierre ? ` (${responsableCierre})` : ''}
                  </span>

                  <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 text-sm text-gray-800 whitespace-pre-wrap">
                    {comentarioCierre}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}


      {historialEstados.length > 0 && (
        <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-5 sm:p-6 space-y-4">
          <h3 className="text-base font-bold text-gray-900 flex items-center gap-2">
            <FiClock className="w-5 h-5 text-primary" aria-hidden="true" />
            Historial de Estados ({historialEstados.length})
          </h3>
          <ol className="space-y-3 border-l-2 border-gray-200 pl-4">
            {historialEstados.map((eventoHistorial) => {
              const nombreAutor = `${eventoHistorial.usuario_cambio?.nombre || ''} ${eventoHistorial.usuario_cambio?.apellido || ''}`.trim();
              return (
                <li key={eventoHistorial.id_historial} className="relative space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <StatusBadge status={eventoHistorial.estado} />
                      <span className="text-xs font-semibold text-gray-700">
                        {nombreAutor || 'Usuario'}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono text-gray-600">
                      {formatearFechaHoraChile(eventoHistorial.fecha_creacion, {}, '')}
                    </span>
                  </div>
                  {eventoHistorial.comentario && (
                    <p className="text-xs text-gray-700 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 whitespace-pre-wrap">
                      {eventoHistorial.comentario}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      )}

      {(transicionesDisponiblesPatch.length > 0 || esTecnicoBloqueadoPorOwnership) && (
        <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-5 sm:p-6 space-y-4">
          <h3 className="text-base font-bold text-gray-900 flex items-center gap-2">
            <FiCheckCircle className="w-5 h-5 text-blue-600" aria-hidden="true" />
            Acciones del Ciclo de Vida
          </h3>


      {idEstadoActual === ESTADOS_INCIDENCIA_ID.EN_DIAGNOSTICO &&
        puedeDiagnosticar &&
        esRolTecnico &&
        esTecnicoAsignado &&
        incidencia.id_orden && (
          <DiagnosticoTecnico
            idOrden={incidencia.id_orden}
            diagnosticoInicial={incidencia.diagnostico_tecnico || ''}
            onGuardado={cargarIncidencia}
          />
        )}

          {transicionesDisponiblesPatch.length > 0 ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                {transicionesDisponiblesPatch
                  .filter(
                    (transicion) =>
                      !(
                        transicion.id_estado_origen ===
                          ESTADOS_INCIDENCIA_ID.EN_REPARACION &&
                        transicion.id_estado_destino ===
                          ESTADOS_INCIDENCIA_ID.RESUELTA
                      ),
                  )
                  .map((transicion) => {
                  const meta = obtenerMetadatosAccionTransicion(
                    transicion.id_estado_origen,
                    transicion.id_estado_destino,
                  );
                  const claseBoton =
                    meta.variante === 'danger'
                      ? 'bg-red-700 hover:bg-red-800 text-white'
                      : meta.variante === 'warning'
                        ? 'bg-amber-700 hover:bg-amber-800 text-white'
                        : meta.variante === 'success'
                          ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                          : meta.variante === 'neutral'
                            ? 'bg-slate-800 hover:bg-slate-900 text-white'
                            : 'bg-blue-700 hover:bg-blue-800 text-white';

                  return (
                    <button
                      key={`${transicion.id_estado_origen}-${transicion.id_estado_destino}`}
                      type="button"
                      disabled={
                        ejecutandoTransicion ||
                        (
                          transicion.id_estado_origen ===
                            ESTADOS_INCIDENCIA_ID.EN_DIAGNOSTICO &&
                          transicion.id_estado_destino ===
                            ESTADOS_INCIDENCIA_ID.EN_REPARACION &&
                          !incidencia.diagnostico_tecnico?.trim()
                        )
                      }
                      onClick={() => {
                        if (transicion.requiere_comentario) {
                          setTransicionPendiente(transicion);
                          setComentarioTransicion('');
                        } else {
                          void ejecutarTransicionEstado(transicion);
                        }
                      }}
                      className={`px-4 py-2.5 rounded-xl font-bold text-xs shadow-xs flex items-center justify-center gap-2 cursor-pointer min-h-[44px] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 ${claseBoton}`}
                    >
                      <FiCheckCircle className="w-4 h-4" aria-hidden="true" />
                      <span>{meta.etiqueta}</span>
                    </button>
                  );
                })}

                {idEstadoActual === ESTADOS_INCIDENCIA_ID.EN_REPARACION &&
                  puedeResolver &&
                  esTecnicoAsignado && (
                    <button
                      type="button"
                      onClick={() => setIsModalOpen(true)}
                      className="btn-hover-emerald px-4 py-2.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 rounded-xl font-bold text-xs shadow-xs flex items-center justify-center gap-2 cursor-pointer min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                    >
                      <FiFileText className="w-4 h-4" aria-hidden="true" />
                      <span>Registrar informe de resolución</span>
                    </button>
                  )}
              </div>

              {transicionPendiente && (
                <div className="bg-slate-50 border border-slate-300 rounded-xl p-4 space-y-3">
                  <div>
                    <p className="text-xs font-bold text-gray-900">
                      {
                        obtenerMetadatosAccionTransicion(
                          transicionPendiente.id_estado_origen,
                          transicionPendiente.id_estado_destino,
                        ).etiqueta
                      }{' '}
                      (comentario obligatorio)
                    </p>
                    <p className="text-xs text-gray-600 mt-0.5">
                      {
                        obtenerMetadatosAccionTransicion(
                          transicionPendiente.id_estado_origen,
                          transicionPendiente.id_estado_destino,
                        ).descripcion
                      }
                    </p>
                  </div>
                  <textarea
                    rows={3}
                    maxLength={500}
                    value={comentarioTransicion}
                    onChange={(evento) => setComentarioTransicion(evento.target.value)}
                    placeholder="Ingresa el detalle o motivo de esta transición..."
                    aria-label="Comentario obligatorio para el cambio de estado"
                    className="w-full p-3 text-sm bg-white border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={ejecutandoTransicion}
                      onClick={() => {
                        setTransicionPendiente(null);
                        setComentarioTransicion('');
                      }}
                      className="px-3.5 py-2 rounded-lg text-xs font-semibold border border-gray-300 text-gray-700 bg-white hover:bg-gray-100 cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={ejecutandoTransicion || !comentarioTransicion.trim()}
                      onClick={() =>
                        void ejecutarTransicionEstado(
                          transicionPendiente,
                          comentarioTransicion,
                        )
                      }
                      className="px-4 py-2 rounded-lg text-xs font-bold text-white bg-primary hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
                    >
                      {ejecutandoTransicion ? 'Guardando...' : 'Confirmar cambio de estado'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="bg-amber-50 border border-amber-200 p-4 rounded-xl flex items-start gap-3 text-amber-900">
              <FiShield className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
              <div className="text-xs space-y-1">
                <p className="font-bold text-amber-950">Acceso restringido a la intervención técnica</p>
                <p>
                  Esta incidencia está asignada a <strong>{esTecnicoAsignado && nombreSesionCompleto ? nombreSesionCompleto : (incidencia.asignado || 'otro técnico')}</strong>. Solo el técnico asignado puede avanzar su diagnóstico, reparación o resolución.
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal de Cierre */}
      <ModalCierreMantenimiento
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        orden={{
          id_orden: incidencia.orden_trabajo?.id_orden || incidencia.id_orden || `ORD-${incidencia.id}`,
          incidencia_id: incidencia.id,
          id_incidencia: incidencia.id,
          id: incidencia.id,
          id_tecnico: incidencia.orden_trabajo?.id_tecnico || incidencia.id_tecnico_asignado,
          id_tecnico_asignado: incidencia.orden_trabajo?.id_tecnico || incidencia.id_tecnico_asignado,
          nombre_tecnico: incidencia.orden_trabajo?.nombre_tecnico || incidencia.asignado,
          orden_trabajo: incidencia.orden_trabajo,
          ordenes_trabajo: incidencia.ordenes_trabajo,
          titulo: incidencia.titulo,
          id_activo: incidencia.id_activo,
          resolucion: incidencia.resolucion,
        }}
        tecnicoActual={usuarioSesion}
        onCierreExitoso={handleCierreExitoso}
      />

      {/* Modal Previsualizador de Imagen Cloudinary en Alta Resolución */}
      <ModalPrevisualizadorImagen
        isOpen={Boolean(imagenModal.url)}
        onClose={() => setImagenModal({ url: null, nombre: null })}
        imageUrl={imagenModal.url}
        imageName={imagenModal.nombre}
      />
    </div>
  );
};

export default DetalleIncidencia;