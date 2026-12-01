import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import MetricCard from '../components/MetricCard';
import SkeletonCard from '../components/SkeletonCard';
import SkeletonTable from '../components/SkeletonTable';
import StatusBadge from '../components/StatusBadge';
import BotonExportarExcel from '../components/BotonExportarExcel';
import PanelEstadisticasAnalitica from '../components/PanelEstadisticasAnalitica';
import {
  FiAlertTriangle,
  FiCheckCircle,
  FiClock,
  FiArrowRight,
  FiBox,
  FiActivity
} from 'react-icons/fi';
import { useToast } from '../context/ToastContext';
import { useInfiniteScroll } from '../hooks/useInfiniteScroll';
import { useWebSocket } from '../hooks/useWebSocket';
import {
  aplicarActualizacionIncidenciaEnVivo,
  aplicarNuevaIncidenciaEnVivo,
  sincronizarResumenMetricasEnVivo,
} from '../utils/realtimeIncidencias';
import api from '../services/api';
import { getAccessToken, getUsuarioActual, hasPermission } from '../services/authService';
import {
  ESTADOS_INCIDENCIA_ID,
  esEstadoEnProceso,
  esEstadoPendiente,
  obtenerIdEstadoIncidencia,
  obtenerNombreEstadoCanonico,
} from '../constants/estadosIncidencia.js';
import { formatearFechaChile } from '../utils/fechaChile';

const obtenerClaveIncidencia = (incidencia) =>
  incidencia?.id_incidencia || incidencia?.id || null;

const Dashboard = () => {
  const { showToast } = useToast();

  const puedeExportar = hasPermission('reportes:exportar');
  const usuarioSesion = getUsuarioActual();
  const idUsuarioSesion =
    usuarioSesion?.id_usuario || usuarioSesion?.id || usuarioSesion?.userId || null;
  const nombreSesionCompleto =
    `${usuarioSesion?.nombre || ''} ${usuarioSesion?.apellido || ''}`.trim() || null;

  const [resumenGlobal, setResumenGlobal] = useState(null);
  const [mapaActivos, setMapaActivos] = useState({});
  const [analiticaRefreshTick, setAnaliticaRefreshTick] = useState(0);
  const montadoRef = useRef(true);

  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!getAccessToken()) return undefined;
    let cancelado = false;
    api
      .get('/activos?limit=50', { skipGlobalErrorHandler: true })
      .then((res) => {
        const datos = res.data?.datos || (Array.isArray(res.data) ? res.data : []);
        if (!cancelado && Array.isArray(datos)) {
          const mapa = {};
          for (const a of datos) {
            if (a.id) mapa[a.id] = a;
            if (a.codigoQr) mapa[a.codigoQr] = a;
          }
          setMapaActivos(mapa);
        }
      })
      .catch(() => {});
    return () => {
      cancelado = true;
    };
  }, []);

  const cargarResumenGlobal = useCallback(async () => {
    if (!getAccessToken()) return;
    try {
      const res = await api.get('/incidencias/resumen');
      if (montadoRef.current && res?.data && typeof res.data.total === 'number') {
        setResumenGlobal(res.data);
      }
    } catch {
      // Si el endpoint de resumen no está disponible aún, se usa el cálculo local completo
    }
  }, []);

  useEffect(() => {
    void cargarResumenGlobal();
  }, [cargarResumenGlobal]);

  const fetchIncidenciasCallback = useCallback(async (page, limit) => {
    if (!getAccessToken()) return [];
    try {
      const response = await api.get(`/incidencias?pagina=${page}&limite=${limit}`);
      const data = response.data.datos || response.data.data || response.data;
      return Array.isArray(data) ? data : [];
    } catch (error) {
      const sesionCerradaOCancelada =
        !montadoRef.current ||
        !getAccessToken() ||
        error?.response?.status === 401 ||
        error?.code === 'ERR_CANCELED' ||
        error?.name === 'CanceledError';
      if (!sesionCerradaOCancelada) {
        showToast('Error de conexión con el servidor de Incidencias', 'error');
      }
      throw error;
    }
  }, [showToast]);

  const {
    items: incidencias,
    setItems: setIncidencias,
    loading,
    loadingMore,
    hasMore,
    containerRef,
    sentinelRef,
    sentinelIndex,
    handleContainerScroll,
    reset: recargarListadoIncidencias,
  } = useInfiniteScroll({
    fetchFunction: fetchIncidenciasCallback,
    limit: 15,
    getItemKey: obtenerClaveIncidencia,
  });

  const [filasRecientesWs, setFilasRecientesWs] = useState({});

  const marcarFilaDestacada = useCallback((idInc) => {
    if (!idInc) return;
    setFilasRecientesWs((prev) => ({ ...prev, [idInc]: true }));
    setTimeout(() => {
      setFilasRecientesWs((prev) => {
        if (!prev[idInc]) return prev;
        const copia = { ...prev };
        delete copia[idInc];
        return copia;
      });
    }, 2200);
  }, []);

  // TAL-187: Sincronización reactiva en vivo vía WebSocket (< 500ms, sin perder scroll ni foco)
  useWebSocket(
    {
      onIncidenciaActualizada: (payload) => {
        const idInc = payload?.id_incidencia || payload?.id;
        setIncidencias((prev) => {
          const { lista, itemAnterior, itemActualizado, modificado } =
            aplicarActualizacionIncidenciaEnVivo(prev, payload);
          if (modificado) {
            setResumenGlobal((resPrev) =>
              sincronizarResumenMetricasEnVivo(resPrev, {
                tipo: 'ACTUALIZADA',
                itemAnterior,
                itemNuevo: itemActualizado,
                payload,
              }),
            );
          }
          return lista;
        });
        marcarFilaDestacada(idInc);
        setAnaliticaRefreshTick((prev) => prev + 1);
        void cargarResumenGlobal();
      },
      onNuevaIncidencia: (payload) => {
        const idInc = payload?.id_incidencia || payload?.id;
        setIncidencias((prev) => {
          const { lista, esNueva, item } = aplicarNuevaIncidenciaEnVivo(prev, payload);
          if (esNueva) {
            setResumenGlobal((resPrev) =>
              sincronizarResumenMetricasEnVivo(resPrev, {
                tipo: 'NUEVA',
                itemNuevo: item,
                payload,
              }),
            );
          }
          return lista;
        });
        marcarFilaDestacada(idInc);
        setAnaliticaRefreshTick((prev) => prev + 1);
        void cargarResumenGlobal();
      },
    },
    { salas: ['incidencias', 'coordinadores'] },
  );

  useEffect(() => {
    const handleIncidenciaCreada = () => {
      void cargarResumenGlobal();
      setAnaliticaRefreshTick((prev) => prev + 1);
      recargarListadoIncidencias();
    };
    window.addEventListener('incidencia-creada', handleIncidenciaCreada);
    window.addEventListener('offline-sync-completed', handleIncidenciaCreada);
    return () => {
      window.removeEventListener('incidencia-creada', handleIncidenciaCreada);
      window.removeEventListener('offline-sync-completed', handleIncidenciaCreada);
    };
  }, [cargarResumenGlobal, recargarListadoIncidencias]);

  const resumenMetricas = useMemo(() => {
    let localResueltas = 0;
    let localCerradas = 0;
    let localPendientes = 0;
    let localEnProceso = 0;
    let localCriticas = 0;

    incidencias.forEach((item) => {
      const idEstado = obtenerIdEstadoIncidencia(item.estado);
      const prioridadNombre = (item.prioridad_relativa || item.prioridad || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');

      if (idEstado === ESTADOS_INCIDENCIA_ID.CERRADA) {
        localCerradas += 1;
      } else if (
        idEstado === ESTADOS_INCIDENCIA_ID.RESUELTA ||
        idEstado === ESTADOS_INCIDENCIA_ID.VERIFICADA
      ) {
        localResueltas += 1;
      } else {
        if (esEstadoEnProceso(idEstado)) {
          localEnProceso += 1;
        } else if (esEstadoPendiente(idEstado)) {
          localPendientes += 1;
        }
        if (prioridadNombre === 'critica' || prioridadNombre === 'alta') {
          localCriticas += 1;
        }
      }
    });

    const localActivas = localPendientes + localEnProceso;

    if (resumenGlobal && typeof resumenGlobal.total === 'number') {
      const pendientesActivas =
        typeof resumenGlobal.activas === 'number'
          ? resumenGlobal.activas
          : typeof resumenGlobal.pendientes === 'number' &&
              typeof resumenGlobal.en_proceso === 'number'
            ? resumenGlobal.pendientes + resumenGlobal.en_proceso
            : resumenGlobal.pendientes ?? localActivas;

      return {
        total: Math.max(resumenGlobal.total, incidencias.length),
        pendientes: pendientesActivas,
        pendientesRevision: resumenGlobal.pendientes ?? localPendientes,
        enProceso: resumenGlobal.en_proceso ?? localEnProceso,
        criticas: resumenGlobal.criticas ?? localCriticas,
        resueltas: resumenGlobal.resueltas ?? localResueltas,
        cerradas: resumenGlobal.cerradas ?? localCerradas,
      };
    }

    return {
      total: incidencias.length,
      resueltas: localResueltas,
      cerradas: localCerradas,
      pendientes: localActivas,
      pendientesRevision: localPendientes,
      enProceso: localEnProceso,
      criticas: localCriticas,
    };
  }, [incidencias, resumenGlobal]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="text-xl font-bold text-gray-900 tracking-tight">Panel de Control Operativo</h2>
          <p className="text-xs text-gray-600 mt-0.5">
            Monitoreo en tiempo real de órdenes de trabajo e indicadores del sistema.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            to="/trazabilidad"
            className="btn-hover-subtle inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold bg-indigo-50 border border-indigo-200 text-indigo-700 rounded-lg hover:bg-indigo-100 transition shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <FiActivity className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Trazabilidad Activos</span>
          </Link>
          <Link
            to="/incidencias"
            className="btn-hover-subtle inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold bg-white border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 hover:text-gray-900 transition shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <span>Explorar Órdenes</span>
            <FiArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        </div>
      </div>

      {loading && incidencias.length === 0 && !resumenGlobal ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          <SkeletonCard cantidad={4} tipo="metrica" />
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 animate-fade-in">
          <MetricCard
            title="Total Incidencias"
            value={resumenMetricas.total.toString()}
            icon={FiActivity}
            color="blue"
          />
          <MetricCard
            title="Pendientes / En Proceso"
            value={resumenMetricas.pendientes.toString()}
            subtitle={`${resumenMetricas.pendientesRevision} pendientes · ${resumenMetricas.enProceso} en proceso`}
            icon={FiClock}
            color="orange"
          />
          <MetricCard
            title="Incidencias Críticas"
            value={resumenMetricas.criticas.toString()}
            icon={FiAlertTriangle}
            color="red"
          />
          <MetricCard
            title="Órdenes Resueltas"
            value={resumenMetricas.resueltas.toString()}
            subtitle={`${resumenMetricas.cerradas} cerradas`}
            icon={FiCheckCircle}
            color="green"
          />
        </div>
      )}

      {/* TAL-207: Estadísticas de Activos (TAL-6) y Métricas MTTR de Resolución (TAL-128) */}
      <PanelEstadisticasAnalitica refreshTrigger={analiticaRefreshTick} />

      <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
          <div>
            <div className="flex items-center gap-3 flex-wrap">
              <h3 className="font-semibold text-gray-900 text-sm">Órdenes de Trabajo e Incidencias Recientes</h3>
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                {resumenMetricas.total > incidencias.length
                  ? `${incidencias.length} de ${resumenMetricas.total} registros cargados`
                  : `${incidencias.length} registros cargados`}
              </span>
            </div>
            <p className="text-xs text-gray-600 mt-0.5">
              Listado con desplazamiento infinito de reportes activos en la plataforma
            </p>
          </div>
          <div className="flex items-center gap-2">
            {puedeExportar && <BotonExportarExcel variant="compact" />}
            <Link
              to="/incidencias"
              className="text-xs text-blue-700 hover:text-blue-900 font-semibold flex items-center gap-1 rounded px-1 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <span>Ver todas</span>
              <FiArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>

        <div
          ref={containerRef}
          onScroll={handleContainerScroll}
          className="overflow-x-auto overflow-y-auto overscroll-contain max-h-[520px]"
        >
          <table className="w-full text-left text-sm text-gray-700">
            <thead className="bg-gray-50 text-gray-700 uppercase text-xs sticky top-0 z-10 shadow-xs">
              <tr>
                <th scope="col" className="px-6 py-3 font-semibold">ID / Asunto</th>
                <th scope="col" className="px-6 py-3 font-semibold">Activo</th>
                <th scope="col" className="px-6 py-3 font-semibold">Estado</th>
                <th scope="col" className="px-6 py-3 font-semibold">Fecha / Asignación</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 bg-white">
              {loading && incidencias.length === 0 ? (
                <SkeletonTable soloFilas columnas={4} filas={5} />
              ) : incidencias.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-6 py-12 text-center text-sm text-gray-600">
                    No hay incidencias registradas en el sistema.
                  </td>
                </tr>
              ) : (
                incidencias.map((inc, index) => {
                  const isSentinel = index === sentinelIndex;
                  
                  const estadoTexto = obtenerNombreEstadoCanonico(inc.estado);
                  
                  // Leer la ID real (id_incidencia)
                  const idTexto = inc.id_incidencia || inc.id;
                  
                  const fechaTexto = inc.fecha_creacion
                    ? formatearFechaChile(inc.fecha_creacion, {}, inc.fecha || 'Reciente')
                    : (inc.fecha || 'Reciente');

                  // Mapeo seguro para el técnico asignado o reportante real (evitando UUIDs crudos)
                  const esUuid = (v) =>
                    typeof v === 'string' &&
                    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
                  const idTecnicoInc = inc.orden_trabajo?.id_tecnico || inc.id_tecnico || null;
                  const esMiOrden = Boolean(
                    idUsuarioSesion &&
                      idTecnicoInc &&
                      String(idTecnicoInc).toLowerCase() === String(idUsuarioSesion).toLowerCase()
                  );
                  const esMiReporte = Boolean(
                    idUsuarioSesion &&
                      inc.id_reportante &&
                      String(inc.id_reportante).toLowerCase() === String(idUsuarioSesion).toLowerCase()
                  );
                  const candidatoTec = inc.nombre_tecnico || inc.orden_trabajo?.nombre_tecnico || inc.tecnico_asignado || null;
                  const nombreTecLimpio =
                    candidatoTec && !esUuid(candidatoTec)
                      ? candidatoTec
                      : esMiOrden && nombreSesionCompleto
                        ? nombreSesionCompleto
                        : null;
                  const esSistemaCron =
                    typeof inc.id_reportante === 'string' &&
                    inc.id_reportante.trim().toLowerCase() === '00000000-0000-4000-8000-000000000001';
                  const nombreRepLimpio =
                    inc.nombre_reportante && !esUuid(inc.nombre_reportante)
                      ? inc.nombre_reportante
                      : esSistemaCron
                        ? 'Sistema (Mantenimiento Preventivo)'
                        : esMiReporte && nombreSesionCompleto
                          ? nombreSesionCompleto
                          : null;

                  const usuarioAsignado = nombreTecLimpio
                    ? `Técnico: ${nombreTecLimpio}`
                    : inc.asignado && !esUuid(inc.asignado)
                      ? inc.asignado
                      : idTecnicoInc
                        ? `Técnico ID: ${String(idTecnicoInc).substring(0, 8)}`
                        : nombreRepLimpio
                          ? `Reportante: ${nombreRepLimpio}`
                          : inc.id_reportante
                            ? `Reportante ID: ${inc.id_reportante.substring(0, 8)}`
                            : 'Sin asignar';

                  const activoCat = mapaActivos[inc.id_activo];
                  const etiquetaActivo =
                    inc.codigo_qr_activo ||
                    activoCat?.codigoQr ||
                    inc.nombre_activo ||
                    activoCat?.nombre ||
                    (inc.id_activo ? `${inc.id_activo.substring(0, 8)}...` : null);

                  const esDestacadaWs = Boolean(idTexto && filasRecientesWs[idTexto]);

                  return (
                    <tr
                      key={idTexto || `inc-${index}`}
                      ref={isSentinel ? sentinelRef : null}
                      className={`hover:bg-gray-50 transition-colors duration-300 ${
                        esDestacadaWs ? 'bg-emerald-50/70' : ''
                      }`}
                    >
                      <td className="px-6 py-4">
                        <div className="flex flex-col">
                          <Link
                            to={`/incidencias/${encodeURIComponent(idTexto || '')}`}
                            className="font-mono text-xs font-semibold text-blue-700 hover:text-blue-900 hover:underline w-fit rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                          >
                            {idTexto ? idTexto.substring(0, 13) : 'INC-#'}
                          </Link>
                          <span className="font-medium text-gray-900 mt-0.5">{inc.titulo || 'Sin título'}</span>
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        {inc.id_activo ? (
                          <Link
                            to={`/trazabilidad/${encodeURIComponent(inc.id_activo)}`}
                            className="inline-flex items-center gap-1 font-mono text-xs px-2 py-0.5 bg-gray-100 hover:bg-blue-50 text-gray-800 hover:text-blue-700 rounded border border-gray-200 hover:border-blue-300 transition-colors shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                            title={`Ver trazabilidad de ${etiquetaActivo || inc.id_activo}`}
                          >
                            <FiBox className="w-3 h-3 text-gray-600" aria-hidden="true" />
                            <span>{etiquetaActivo}</span>
                          </Link>
                        ) : (
                          <span className="font-mono text-xs text-gray-600">N/A</span>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        <StatusBadge status={estadoTexto} />
                      </td>
                      <td className="px-6 py-4 text-xs text-gray-700">
                        <div>{fechaTexto}</div>
                        <div className="text-[11px] text-gray-600 font-medium mt-0.5">
                          {usuarioAsignado}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>

          {loadingMore && (
            <div role="status" aria-live="polite" className="flex justify-center items-center py-4 bg-gray-50/60 border-t border-gray-100">
              <div className="animate-spin rounded-full h-5 w-5 border-2 border-blue-600 border-t-transparent" aria-hidden="true"></div>
              <span className="ml-2.5 text-xs font-medium text-gray-700">Cargando siguientes incidencias...</span>
            </div>
          )}

          {!hasMore && incidencias.length > 0 && (
            <div role="status" aria-live="polite" className="text-center py-3 text-xs text-gray-600 font-medium bg-gray-50/40 border-t border-gray-100">
              Se han cargado todas las incidencias disponibles ({incidencias.length})
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default Dashboard;