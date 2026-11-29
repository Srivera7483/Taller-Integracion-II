import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useSearchParams, Link } from 'react-router-dom';
import {
  FiActivity,
  FiBox,
  FiAlertTriangle,
  FiTool,
  FiCheckCircle,
  FiClock,
  FiMapPin,
  FiCalendar,
  FiFilter,
  FiRefreshCw,
} from 'react-icons/fi';
import StatusBadge from '../components/StatusBadge';
import TimelineActivo from '../components/TimelineActivo';
import { useToast } from '../context/ToastContext';
import { hasPermission } from '../services/authService';
import {
  obtenerTrazabilidadActivoApi,
  obtenerActivosParaTrazabilidad,
} from '../services/trazabilidadService';
import {
  obtenerActivoTrazabilidadSesion,
  guardarActivoTrazabilidadSesion,
  limpiarActivoTrazabilidadSesion,
} from '../utils/trazabilidadSessionStorage';
import { formatearFechaChile } from '../utils/fechaChile';

const ETIQUETAS_ESTADO_ACTIVO = {
  OPERATIVO: 'Operativo',
  EN_REVISION: 'En Revisión',
  EN_MANTENIMIENTO: 'En Mantenimiento',
  DADO_DE_BAJA: 'Dado de Baja',
};

const formatearEstadoActivo = (estado) => {
  if (!estado) return 'N/D';
  const normalizado = String(estado).trim().toUpperCase();
  return ETIQUETAS_ESTADO_ACTIVO[normalizado] || estado;
};

const Trazabilidad = () => {
  const { idActivo } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const { showToast } = useToast();

  const activoEnUrl = idActivo || searchParams.get('id_activo') || '';
  const [activoSeleccionado, setActivoSeleccionado] = useState(
    () => activoEnUrl || obtenerActivoTrazabilidadSesion(),
  );

  const [listaActivos, setListaActivos] = useState([]);
  const [cargandoActivos, setCargandoActivos] = useState(true);
  const [errorCatalogo, setErrorCatalogo] = useState('');

  const [datosTrazabilidad, setDatosTrazabilidad] = useState(null);
  const [errorTrazabilidad, setErrorTrazabilidad] = useState('');
  const [cargando, setCargando] = useState(() =>
    Boolean(activoEnUrl || obtenerActivoTrazabilidadSesion()),
  );
  const [filtroTipo, setFiltroTipo] = useState('todos');
  const [paginaActual, setPaginaActual] = useState(1);
  const limitePorPagina = 10;

  const puedeReportarFalla = hasPermission('incidencias:crear');

  useEffect(() => {
    if (activoEnUrl) {
      guardarActivoTrazabilidadSesion(activoEnUrl);
    }
  }, [activoEnUrl]);

  const cargarCatalogoActivos = useCallback(async () => {
    setCargandoActivos(true);
    setErrorCatalogo('');
    const resultadoCatalogo = await obtenerActivosParaTrazabilidad({ limit: 50 });

    if (resultadoCatalogo.ok) {
      setListaActivos(resultadoCatalogo.datos);
    } else {
      setErrorCatalogo(resultadoCatalogo.mensaje);
    }
    setCargandoActivos(false);
  }, []);

  useEffect(() => {
    let cancelado = false;

    const inicializarCatalogo = async () => {
      const resultadoCatalogo = await obtenerActivosParaTrazabilidad({ limit: 50 });
      if (cancelado) return;

      if (resultadoCatalogo.ok) {
        setListaActivos(resultadoCatalogo.datos);
        setErrorCatalogo('');
      } else {
        setErrorCatalogo(resultadoCatalogo.mensaje);
      }
      setCargandoActivos(false);
    };

    void inicializarCatalogo();
    return () => {
      cancelado = true;
    };
  }, []);

  const activoEfectivo = activoEnUrl || activoSeleccionado;

  const cargarDatos = useCallback(
    async ({ esRefrescoManual = false } = {}) => {
      if (!activoEfectivo) {
        setCargando(false);
        return;
      }

      setCargando(true);
      setErrorTrazabilidad('');

      const respuesta = await obtenerTrazabilidadActivoApi(activoEfectivo, {
        page: paginaActual,
        limit: limitePorPagina,
        tipoFiltro: filtroTipo,
      });

      if (respuesta.ok) {
        setDatosTrazabilidad(respuesta.data);
        setErrorTrazabilidad('');
        if (esRefrescoManual) {
          showToast('Historial de trazabilidad actualizado.', 'success');
        }
      } else {
        setDatosTrazabilidad(null);
        setErrorTrazabilidad(respuesta.mensaje);
        if (esRefrescoManual) {
          showToast(respuesta.mensaje, 'error');
        }
      }

      setCargando(false);
    },
    [activoEfectivo, paginaActual, filtroTipo, showToast],
  );

  useEffect(() => {
    let cancelado = false;

    const ejecutarConsulta = async () => {
      if (!activoEfectivo) return;

      const respuesta = await obtenerTrazabilidadActivoApi(activoEfectivo, {
        page: paginaActual,
        limit: limitePorPagina,
        tipoFiltro: filtroTipo,
      });

      if (cancelado) return;

      if (respuesta.ok) {
        setDatosTrazabilidad(respuesta.data);
        setErrorTrazabilidad('');
      } else {
        setDatosTrazabilidad(null);
        setErrorTrazabilidad(respuesta.mensaje);
      }

      setCargando(false);
    };

    void ejecutarConsulta();
    return () => {
      cancelado = true;
    };
  }, [activoEfectivo, paginaActual, filtroTipo]);

  const handleCambiarActivo = (nuevoId) => {
    if (!nuevoId) {
      setActivoSeleccionado('');
      limpiarActivoTrazabilidadSesion();
      setDatosTrazabilidad(null);
      setErrorTrazabilidad('');
      setPaginaActual(1);
      setCargando(false);
      setSearchParams({});
      return;
    }

    setActivoSeleccionado(nuevoId);
    guardarActivoTrazabilidadSesion(nuevoId);
    setPaginaActual(1);
    setCargando(true);
    setErrorTrazabilidad('');
    setSearchParams({ id_activo: nuevoId });
  };

  const handleCambiarFiltroTipo = (nuevoTipo) => {
    if (nuevoTipo === filtroTipo) return;
    setFiltroTipo(nuevoTipo);
    setPaginaActual(1);
    setCargando(true);
  };

  const handleCambiarPagina = (nuevaPagina) => {
    setPaginaActual(nuevaPagina);
    setCargando(true);
  };

  const handleReintentarTodo = () => {
    if (listaActivos.length === 0) {
      void cargarCatalogoActivos();
    }
    if (activoEfectivo) {
      void cargarDatos({ esRefrescoManual: true });
    }
  };

  const activo = datosTrazabilidad?.activo;
  const resumen = datosTrazabilidad?.resumenEstadistico;
  const opcionesSelector =
    activoEfectivo && !listaActivos.some((item) => item.id === activoEfectivo)
      ? [{ id: activoEfectivo, nombre: activo?.nombre || 'Activo consultado' }, ...listaActivos]
      : listaActivos;

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-5 rounded-xl border border-gray-200 shadow-2xs">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 rounded-lg bg-primary-50 text-primary">
              <FiActivity className="w-5 h-5" aria-hidden="true" />
            </span>
            <h2 className="text-xl font-bold text-gray-900 tracking-tight">
              Trazabilidad y Ciclo de Vida del Activo
            </h2>
          </div>
          <p className="text-xs text-gray-600 mt-1 max-w-2xl">
            Historial consolidado de incidencias históricas, reparaciones realizadas y cambios de estado.
          </p>
        </div>

        <div className="flex items-center flex-wrap gap-2.5">
          <div className="relative">
            <label htmlFor="selector-activo-trazabilidad" className="sr-only">
              Seleccionar activo para consultar trazabilidad
            </label>
            <select
              id="selector-activo-trazabilidad"
              aria-label="Seleccionar activo para consultar trazabilidad"
              value={activoEfectivo}
              disabled={cargandoActivos && opcionesSelector.length === 0}
              onChange={(evento) => handleCambiarActivo(evento.target.value)}
              className="px-3 py-2 text-xs font-semibold bg-gray-50 border border-gray-300 rounded-lg text-gray-800 focus:ring-2 focus:ring-primary/20 focus:border-primary focus:outline-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition shadow-2xs pr-8 disabled:opacity-60"
            >
              <option value="">
                {cargandoActivos && opcionesSelector.length === 0
                  ? 'Cargando activos...'
                  : opcionesSelector.length === 0
                    ? 'Sin activos disponibles'
                    : 'Selecciona un activo...'}
              </option>
              {opcionesSelector.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.id} - {item.nombre}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={handleReintentarTodo}
            title="Refrescar trazabilidad"
            aria-label="Refrescar trazabilidad"
            className="p-2 text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded-lg transition border border-gray-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <FiRefreshCw className={`w-4 h-4 ${cargando ? 'animate-spin' : ''}`} aria-hidden="true" />
          </button>
        </div>
      </div>

      {datosTrazabilidad?.degradado && datosTrazabilidad?.advertencia && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start gap-3 p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs"
        >
          <FiAlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
          <p className="font-medium">{datosTrazabilidad.advertencia}</p>
        </div>
      )}

      {(errorTrazabilidad || (!activoEfectivo && errorCatalogo)) && (
        <div
          role="alert"
          className="bg-red-50 border border-red-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            <FiAlertTriangle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-red-900">
                No fue posible cargar la trazabilidad
              </h3>
              <p className="text-xs text-red-800">
                {errorTrazabilidad || errorCatalogo}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleReintentarTodo}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-bold shadow-xs transition cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 focus-visible:ring-offset-1"
          >
            <FiRefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reintentar</span>
          </button>
        </div>
      )}

      {!cargando && !errorTrazabilidad && !errorCatalogo && !activoEfectivo && (
        <div className="bg-white rounded-xl p-8 border border-gray-200 text-center space-y-2">
          <FiBox className="w-8 h-8 text-gray-500 mx-auto" aria-hidden="true" />
          {cargandoActivos ? (
            <p className="text-sm font-semibold text-gray-800">
              Cargando catálogo de activos...
            </p>
          ) : listaActivos.length === 0 ? (
            <>
              <p className="text-sm font-semibold text-gray-800">
                No hay activos registrados para mostrar trazabilidad
              </p>
              <p className="text-xs text-gray-600">
                Cuando existan equipos en el inventario institucional podrás consultar aquí su historial completo.
              </p>
            </>
          ) : (
            <>
              <p className="text-sm font-semibold text-gray-800">
                Selecciona un activo para ver su trazabilidad
              </p>
              <p className="text-xs text-gray-600">
                Elige un equipo en el desplegable superior para consultar su historial de hitos, mantenimientos e incidencias.
              </p>
            </>
          )}
        </div>
      )}

      {activo && (
        <div className="bg-white rounded-xl p-5 border border-gray-200 shadow-2xs space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start gap-4">
              <div className="w-14 h-14 rounded-xl bg-primary text-white flex items-center justify-center shadow-md shadow-primary/20 flex-shrink-0">
                <FiBox className="w-7 h-7" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono text-xs font-bold text-primary bg-primary-50 px-2 py-0.5 rounded-lg border border-primary-200">
                    {activo.codigoQr || activo.codigo_qr || activo.id}
                  </span>
                  <span className="text-xs font-semibold px-2 py-0.5 bg-gray-100 text-gray-700 rounded-lg border border-gray-200">
                    {activo.categoria}
                  </span>
                  <StatusBadge status={activo.estadoActual || activo.estado} />
                </div>
                <h3 className="text-lg font-bold text-gray-900 mt-1 break-words">
                  {activo.nombre}
                </h3>
                <p className="text-xs text-gray-600 font-mono mt-0.5 break-words">
                  Modelo: {activo.modelo || 'N/D'} • N/S: {activo.numeroSerie || activo.numero_serie || 'N/D'}
                </p>
              </div>
            </div>

            {puedeReportarFalla && (
              <div className="flex items-center gap-2 flex-shrink-0">
                <Link
                  to={`/incidencias/nueva?id_activo=${encodeURIComponent(activo.id)}`}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200 rounded-xl hover:bg-rose-100 hover:text-rose-800 transition shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <FiAlertTriangle className="w-4 h-4 text-rose-600" aria-hidden="true" />
                  <span>Reportar Falla en este Activo</span>
                </Link>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-gray-100 text-xs text-gray-600">
            <div className="flex items-center gap-2">
              <FiMapPin className="text-gray-500 w-4 h-4 flex-shrink-0" aria-hidden="true" />
              <div className="truncate">
                <span className="text-gray-600 block text-[10px] uppercase font-bold">Ubicación</span>
                <span className="font-semibold text-gray-800">{activo.ubicacion}</span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <FiCalendar className="text-gray-500 w-4 h-4 flex-shrink-0" aria-hidden="true" />
              <div className="truncate">
                <span className="text-gray-600 block text-[10px] uppercase font-bold">Fecha de Registro</span>
                <span className="font-semibold text-gray-800">
                  {formatearFechaChile(activo.fechaRegistro, {}, 'N/D')}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <FiBox className="text-gray-500 w-4 h-4 flex-shrink-0" aria-hidden="true" />
              <div className="truncate">
                <span className="text-gray-600 block text-[10px] uppercase font-bold">Categoría</span>
                <span className="font-semibold text-gray-800">{activo.categoria}</span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <FiActivity className="text-gray-500 w-4 h-4 flex-shrink-0" aria-hidden="true" />
              <div className="truncate">
                <span className="text-gray-600 block text-[10px] uppercase font-bold">Estado Operativo</span>
                <span className="font-bold text-gray-900">
                  {formatearEstadoActivo(activo.estadoActual || activo.estado)}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {resumen && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
          <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-2xs flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold text-gray-600 uppercase tracking-wider">Hitos Totales</p>
              <p className="text-2xl font-bold text-gray-900 font-mono mt-0.5">{resumen.totalHitos}</p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-gray-100 text-gray-700 flex items-center justify-center">
              <FiClock className="w-4 h-4" aria-hidden="true" />
            </div>
          </div>

          <div className="bg-rose-50/70 p-4 rounded-xl border border-rose-200 shadow-2xs flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold text-rose-800 uppercase tracking-wider">Fallos Registrados</p>
              <p className="text-2xl font-bold text-rose-950 font-mono mt-0.5">{resumen.totalFallos}</p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-rose-200/80 text-rose-800 flex items-center justify-center">
              <FiAlertTriangle className="w-4 h-4" aria-hidden="true" />
            </div>
          </div>

          <div className="bg-primary-50/70 p-4 rounded-xl border border-primary-200 shadow-2xs flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold text-primary uppercase tracking-wider">Mantenimientos</p>
              <p className="text-2xl font-bold text-primary-950 font-mono mt-0.5">{resumen.totalMantenimientos}</p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-primary-200/80 text-primary flex items-center justify-center">
              <FiTool className="w-4 h-4" aria-hidden="true" />
            </div>
          </div>

          <div className="bg-emerald-50/70 p-4 rounded-xl border border-emerald-200 shadow-2xs flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold text-emerald-800 uppercase tracking-wider">Resoluciones</p>
              <p className="text-2xl font-bold text-emerald-950 font-mono mt-0.5">{resumen.totalResoluciones}</p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-emerald-200/80 text-emerald-800 flex items-center justify-center">
              <FiCheckCircle className="w-4 h-4" aria-hidden="true" />
            </div>
          </div>
        </div>
      )}

      {(activo || cargando) && !errorTrazabilidad && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl p-3 border border-gray-200 shadow-2xs flex items-center justify-between flex-wrap gap-2.5">
            <div role="group" aria-label="Filtrar hitos de trazabilidad" className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-bold text-gray-600 uppercase tracking-wider flex items-center gap-1.5 mr-1">
                <FiFilter className="w-3.5 h-3.5 text-gray-500" aria-hidden="true" />
                Filtrar Hitos:
              </span>

              <button
                type="button"
                aria-pressed={filtroTipo === 'todos'}
                onClick={() => handleCambiarFiltroTipo('todos')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  filtroTipo === 'todos'
                    ? 'bg-gray-900 text-white shadow-xs'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary`}
              >
                Todos ({resumen?.totalHitos || 0})
              </button>

              <button
                type="button"
                aria-pressed={filtroTipo === 'fallo'}
                onClick={() => handleCambiarFiltroTipo('fallo')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all border cursor-pointer ${
                  filtroTipo === 'fallo'
                    ? 'bg-rose-700 text-white border-rose-700 shadow-xs'
                    : 'bg-rose-50/70 text-rose-800 border-rose-200 hover:bg-rose-100'
                } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary`}
              >
                <FiAlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Fallos ({resumen?.totalFallos || 0})</span>
              </button>

              <button
                type="button"
                aria-pressed={filtroTipo === 'mantenimiento'}
                onClick={() => handleCambiarFiltroTipo('mantenimiento')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all border cursor-pointer ${
                  filtroTipo === 'mantenimiento'
                    ? 'bg-primary text-white border-primary shadow-xs'
                    : 'bg-primary-50/70 text-primary border-primary-200 hover:bg-primary-100'
                } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary`}
              >
                <FiTool className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Mantenimientos ({resumen?.totalMantenimientos || 0})</span>
              </button>

              <button
                type="button"
                aria-pressed={filtroTipo === 'resolucion'}
                onClick={() => handleCambiarFiltroTipo('resolucion')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all border cursor-pointer ${
                  filtroTipo === 'resolucion'
                    ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs'
                    : 'bg-emerald-50/70 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary`}
              >
                <FiCheckCircle className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Resoluciones ({resumen?.totalResoluciones || 0})</span>
              </button>
            </div>
          </div>

          <div className="bg-white rounded-xl p-5 sm:p-6 border border-gray-200 shadow-2xs">
            <TimelineActivo
              eventos={datosTrazabilidad?.trazabilidad || []}
              paginacion={datosTrazabilidad?.paginacion}
              onCambiarPagina={handleCambiarPagina}
              cargando={cargando}
            />
          </div>
        </div>
      )}
    </div>
  );
};

export default Trazabilidad;
