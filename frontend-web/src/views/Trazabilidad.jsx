import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useParams, useSearchParams, useNavigate, Link } from 'react-router-dom';
import {
  FiActivity,
  FiArrowLeft,
  FiArrowRight,
  FiBox,
  FiAlertTriangle,
  FiTool,
  FiCheckCircle,
  FiClock,
  FiMapPin,
  FiCalendar,
  FiFilter,
  FiRefreshCw,
  FiSearch,
  FiX,
} from 'react-icons/fi';
import StatusBadge from '../components/StatusBadge';
import SkeletonTable from '../components/SkeletonTable';
import TimelineActivo from '../components/TimelineActivo';
import { useToast } from '../context/ToastContext';
import { hasPermission } from '../services/authService';
import {
  obtenerTrazabilidadActivoApi,
  obtenerActivosParaTrazabilidad,
  filtrarActivosTrazabilidad,
} from '../services/trazabilidadService';
import { limpiarActivoTrazabilidadSesion } from '../utils/trazabilidadSessionStorage';
import { formatearFechaChile } from '../utils/fechaChile';

const ETIQUETAS_ESTADO_ACTIVO = {
  OPERATIVO: 'Operativo',
  EN_REVISION: 'En Revisión',
  EN_MANTENIMIENTO: 'En Mantenimiento',
  DADO_DE_BAJA: 'Dado de Baja',
};

const ESTADOS_FILTRO = ['OPERATIVO', 'EN_REVISION', 'EN_MANTENIMIENTO', 'DADO_DE_BAJA'];

const formatearEstadoActivo = (estado) => {
  if (!estado) return 'N/D';
  const normalizado = String(estado).trim().toUpperCase();
  return ETIQUETAS_ESTADO_ACTIVO[normalizado] || estado;
};

const Trazabilidad = () => {
  const { idActivo } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { showToast } = useToast();

  // Solo muestra un activo específico si viene explícitamente en la URL (/trazabilidad/:id o ?id_activo=)
  // Al entrar a /trazabilidad desde la navegación se muestra la lista buscable de activos.
  const activoEfectivo = idActivo || searchParams.get('id_activo') || '';

  // Estado del catálogo buscable de activos
  const [listaActivos, setListaActivos] = useState([]);
  const [paginaCatalogo, setPaginaCatalogo] = useState(1);
  const [hayMasActivos, setHayMasActivos] = useState(false);
  const [cargandoActivos, setCargandoActivos] = useState(true);
  const [cargandoMasActivos, setCargandoMasActivos] = useState(false);
  const [errorCatalogo, setErrorCatalogo] = useState('');
  const [busquedaActivo, setBusquedaActivo] = useState('');
  const [filtroEstadoActivo, setFiltroEstadoActivo] = useState('TODOS');
  const [filtroCategoriaActivo, setFiltroCategoriaActivo] = useState('TODAS');

  // Estado del detalle de trazabilidad del activo seleccionado
  const [datosTrazabilidad, setDatosTrazabilidad] = useState(null);
  const [errorTrazabilidad, setErrorTrazabilidad] = useState('');
  const [cargando, setCargando] = useState(() => Boolean(activoEfectivo));
  const [filtroTipo, setFiltroTipo] = useState('todos');
  const [paginaActual, setPaginaActual] = useState(1);
  const limitePorPagina = 10;

  const puedeReportarFalla = hasPermission('incidencias:crear');

  const cargarCatalogoActivos = useCallback(
    async ({ pagina = 1, anexar = false, esRefrescoManual = false } = {}) => {
      if (anexar) {
        setCargandoMasActivos(true);
      } else {
        setCargandoActivos(true);
        setErrorCatalogo('');
      }

      const resultadoCatalogo = await obtenerActivosParaTrazabilidad({
        limit: 50,
        page: pagina,
      });

      if (resultadoCatalogo.ok) {
        setListaActivos((previos) => {
          if (!anexar) return resultadoCatalogo.datos;
          const vistos = new Set(previos.map((item) => item.uuid || item.id));
          const nuevos = resultadoCatalogo.datos.filter(
            (item) => !vistos.has(item.uuid || item.id),
          );
          return [...previos, ...nuevos];
        });
        setPaginaCatalogo(pagina);
        setHayMasActivos(Boolean(resultadoCatalogo.hayMas));
        setErrorCatalogo('');
        if (esRefrescoManual) {
          showToast('Catálogo de activos actualizado.', 'success');
        }
      } else {
        setErrorCatalogo(resultadoCatalogo.mensaje);
        if (esRefrescoManual) {
          showToast(resultadoCatalogo.mensaje, 'error');
        }
      }

      setCargandoActivos(false);
      setCargandoMasActivos(false);
    },
    [showToast],
  );

  useEffect(() => {
    let cancelado = false;

    const inicializarCatalogo = async () => {
      const resultadoCatalogo = await obtenerActivosParaTrazabilidad({ limit: 50, page: 1 });
      if (cancelado) return;

      if (resultadoCatalogo.ok) {
        setListaActivos(resultadoCatalogo.datos);
        setPaginaCatalogo(1);
        setHayMasActivos(Boolean(resultadoCatalogo.hayMas));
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
    if (!activoEfectivo) {
      setDatosTrazabilidad(null);
      setErrorTrazabilidad('');
      setCargando(false);
      return undefined;
    }

    let cancelado = false;
    setCargando(true);
    setErrorTrazabilidad('');

    const ejecutarConsulta = async () => {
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

  const categoriasDisponibles = useMemo(() => {
    const conjunto = new Set();
    for (const item of listaActivos) {
      if (item.categoria) conjunto.add(String(item.categoria).toUpperCase());
    }
    return Array.from(conjunto).sort();
  }, [listaActivos]);

  const activosFiltrados = useMemo(
    () =>
      filtrarActivosTrazabilidad(listaActivos, {
        busqueda: busquedaActivo,
        filtroEstado: filtroEstadoActivo,
        filtroCategoria: filtroCategoriaActivo,
      }),
    [listaActivos, busquedaActivo, filtroEstadoActivo, filtroCategoriaActivo],
  );

  const hayFiltrosActivos = Boolean(
    busquedaActivo.trim() || filtroEstadoActivo !== 'TODOS' || filtroCategoriaActivo !== 'TODAS',
  );

  const handleSeleccionarActivo = (identificadorActivo) => {
    if (!identificadorActivo) return;
    setFiltroTipo('todos');
    setPaginaActual(1);
    setErrorTrazabilidad('');
    setCargando(true);
    setSearchParams({ id_activo: identificadorActivo });
  };

  const handleVolverALista = () => {
    limpiarActivoTrazabilidadSesion();
    setDatosTrazabilidad(null);
    setErrorTrazabilidad('');
    setFiltroTipo('todos');
    setPaginaActual(1);
    setCargando(false);
    if (idActivo) {
      navigate('/trazabilidad');
    } else {
      setSearchParams({});
    }
  };

  const handleLimpiarFiltrosLista = () => {
    setBusquedaActivo('');
    setFiltroEstadoActivo('TODOS');
    setFiltroCategoriaActivo('TODAS');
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

  const handleRefrescar = () => {
    if (activoEfectivo) {
      void cargarDatos({ esRefrescoManual: true });
    } else {
      void cargarCatalogoActivos({ pagina: 1, anexar: false, esRefrescoManual: true });
    }
  };

  const activo = datosTrazabilidad?.activo;
  const resumen = datosTrazabilidad?.resumenEstadistico;

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Encabezado principal */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-5 rounded-xl border border-gray-200 shadow-2xs">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 rounded-lg bg-primary-50 text-primary">
              <FiActivity className="w-5 h-5" aria-hidden="true" />
            </span>
            <h2 className="text-xl font-bold text-gray-900 tracking-tight">
              {activoEfectivo
                ? 'Trazabilidad y Ciclo de Vida del Activo'
                : 'Trazabilidad de Activos'}
            </h2>
          </div>
          <p className="text-xs text-gray-600 mt-1 max-w-2xl">
            {activoEfectivo
              ? 'Historial consolidado de incidencias históricas, reparaciones realizadas y cambios de estado.'
              : 'Busca y selecciona cualquier activo del inventario institucional para inspeccionar su historial completo.'}
          </p>
        </div>

        <div className="flex items-center flex-wrap gap-2.5">
          {activoEfectivo ? (
            <button
              type="button"
              onClick={handleVolverALista}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-gray-100 hover:bg-gray-200 text-gray-800 rounded-lg border border-gray-200 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <FiArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Volver a la lista de activos</span>
            </button>
          ) : (
            <span className="inline-flex items-center px-3 py-1.5 rounded-full text-xs font-semibold bg-primary-50 text-primary border border-primary-200">
              {activosFiltrados.length} de {listaActivos.length} activos
            </span>
          )}

          <button
            type="button"
            onClick={handleRefrescar}
            title={activoEfectivo ? 'Refrescar trazabilidad' : 'Refrescar lista de activos'}
            aria-label={activoEfectivo ? 'Refrescar trazabilidad' : 'Refrescar lista de activos'}
            className="p-2 text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded-lg transition border border-gray-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <FiRefreshCw
              className={`w-4 h-4 ${cargando || cargandoActivos ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {/* =================================================================== */}
      {/* MODO 1: LISTA BUSCABLE DE ACTIVOS (sin activo fijo preseleccionado) */}
      {/* =================================================================== */}
      {!activoEfectivo && (
        <div className="space-y-4">
          {/* Barra de búsqueda y filtros rápidos */}
          <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-2xs flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
            <div className="relative flex-1">
              <FiSearch
                className="w-4 h-4 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <label htmlFor="buscador-activos-trazabilidad" className="sr-only">
                Buscar activo por nombre, código QR, ubicación, categoría, modelo o número de serie
              </label>
              <input
                id="buscador-activos-trazabilidad"
                type="text"
                value={busquedaActivo}
                onChange={(evento) => setBusquedaActivo(evento.target.value)}
                placeholder="Buscar por nombre, código QR, ubicación, modelo o N/S..."
                aria-label="Buscar activos para consultar trazabilidad"
                className="w-full pl-9 pr-9 py-2 text-sm bg-gray-50 border border-gray-300 rounded-lg text-gray-900 placeholder:text-gray-500 focus:bg-white focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary transition"
              />
              {busquedaActivo && (
                <button
                  type="button"
                  onClick={() => setBusquedaActivo('')}
                  aria-label="Limpiar búsqueda de activos"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-gray-500 hover:text-gray-800 hover:bg-gray-200/70 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <FiX className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-1.5">
                <label
                  htmlFor="filtro-estado-trazabilidad"
                  className="text-xs font-semibold text-gray-700"
                >
                  Estado:
                </label>
                <select
                  id="filtro-estado-trazabilidad"
                  value={filtroEstadoActivo}
                  onChange={(evento) => setFiltroEstadoActivo(evento.target.value)}
                  className="px-2.5 py-2 text-xs font-semibold bg-gray-50 border border-gray-300 rounded-lg text-gray-800 focus:border-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary cursor-pointer"
                >
                  <option value="TODOS">Todos los estados</option>
                  {ESTADOS_FILTRO.map((est) => (
                    <option key={est} value={est}>
                      {formatearEstadoActivo(est)}
                    </option>
                  ))}
                </select>
              </div>

              {categoriasDisponibles.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <label
                    htmlFor="filtro-categoria-trazabilidad"
                    className="text-xs font-semibold text-gray-700"
                  >
                    Categoría:
                  </label>
                  <select
                    id="filtro-categoria-trazabilidad"
                    value={filtroCategoriaActivo}
                    onChange={(evento) => setFiltroCategoriaActivo(evento.target.value)}
                    className="px-2.5 py-2 text-xs font-semibold bg-gray-50 border border-gray-300 rounded-lg text-gray-800 focus:border-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary cursor-pointer"
                  >
                    <option value="TODAS">Todas</option>
                    {categoriasDisponibles.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {hayFiltrosActivos && (
                <button
                  type="button"
                  onClick={handleLimpiarFiltrosLista}
                  className="px-3 py-2 text-xs font-semibold text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg border border-gray-200 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  Limpiar
                </button>
              )}
            </div>
          </div>

          {errorCatalogo && (
            <div
              role="alert"
              className="bg-red-50 border border-red-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="flex items-start gap-3">
                <FiAlertTriangle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <h3 className="text-sm font-bold text-red-900">
                    No fue posible cargar la lista de activos
                  </h3>
                  <p className="text-xs text-red-800">{errorCatalogo}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleRefrescar}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-bold shadow-xs transition cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 focus-visible:ring-offset-1"
              >
                <FiRefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Reintentar</span>
              </button>
            </div>
          )}

          {!errorCatalogo && (
            <div className="bg-white rounded-xl border border-gray-200 shadow-2xs overflow-hidden">
              {/* Vista Móvil (< md): Tarjetas buscables */}
              <div className="md:hidden divide-y divide-gray-100 p-3 space-y-3">
                {cargandoActivos && listaActivos.length === 0 ? (
                  <SkeletonTable modo="tarjetas" filas={4} />
                ) : activosFiltrados.length === 0 ? (
                  <div className="py-10 px-4 text-center space-y-2">
                    <FiBox className="w-8 h-8 text-gray-500 mx-auto" aria-hidden="true" />
                    <p className="text-sm font-semibold text-gray-800">
                      {hayFiltrosActivos
                        ? 'No se encontraron activos que coincidan con tu búsqueda'
                        : 'No hay activos registrados para mostrar trazabilidad'}
                    </p>
                    {hayFiltrosActivos && (
                      <button
                        type="button"
                        onClick={handleLimpiarFiltrosLista}
                        className="mt-2 inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-primary bg-primary-50 hover:bg-primary-100 rounded-lg border border-primary-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        Limpiar filtros
                      </button>
                    )}
                  </div>
                ) : (
                  activosFiltrados.map((item) => (
                    <div
                      key={item.uuid || item.id}
                      className="p-4 rounded-xl border border-gray-200 bg-white space-y-3 shadow-2xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-mono text-[11px] font-bold text-primary bg-primary-50 px-2 py-0.5 rounded-md border border-primary-200 inline-block">
                            {item.codigoQr || item.id}
                          </span>
                          <h3 className="text-sm font-bold text-gray-900 mt-1 break-words">
                            {item.nombre}
                          </h3>
                          {(item.modelo || item.numeroSerie) && (
                            <p className="text-[11px] text-gray-600 font-mono truncate">
                              {[item.modelo, item.numeroSerie ? `N/S: ${item.numeroSerie}` : '']
                                .filter(Boolean)
                                .join(' • ')}
                            </p>
                          )}
                        </div>
                        <StatusBadge status={item.estado} />
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs bg-gray-50 p-2.5 rounded-lg border border-gray-100">
                        <div className="min-w-0">
                          <span className="block text-[10px] font-bold uppercase text-gray-600">
                            Ubicación
                          </span>
                          <span className="font-semibold text-gray-800 truncate block">
                            {item.ubicacion}
                          </span>
                        </div>
                        <div className="min-w-0">
                          <span className="block text-[10px] font-bold uppercase text-gray-600">
                            Categoría
                          </span>
                          <span className="font-semibold text-gray-800 truncate block">
                            {item.categoria}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleSeleccionarActivo(item.id)}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold text-white bg-primary hover:bg-primary-hover rounded-lg transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1"
                      >
                        <span>Ver trazabilidad</span>
                        <FiArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))
                )}
              </div>

              {/* Vista Escritorio (>= md): Tabla buscable */}
              <div className="hidden md:block overflow-x-auto">
                <table className="min-w-full divide-y divide-gray-200 text-left text-sm text-gray-700">
                  <thead className="bg-gray-50">
                    <tr>
                      <th
                        scope="col"
                        className="px-5 py-3.5 text-xs font-bold text-gray-600 uppercase tracking-wider"
                      >
                        Activo
                      </th>
                      <th
                        scope="col"
                        className="px-5 py-3.5 text-xs font-bold text-gray-600 uppercase tracking-wider"
                      >
                        Código QR
                      </th>
                      <th
                        scope="col"
                        className="px-5 py-3.5 text-xs font-bold text-gray-600 uppercase tracking-wider"
                      >
                        Categoría
                      </th>
                      <th
                        scope="col"
                        className="px-5 py-3.5 text-xs font-bold text-gray-600 uppercase tracking-wider"
                      >
                        Ubicación
                      </th>
                      <th
                        scope="col"
                        className="px-5 py-3.5 text-xs font-bold text-gray-600 uppercase tracking-wider"
                      >
                        Estado
                      </th>
                      <th
                        scope="col"
                        className="px-5 py-3.5 text-xs font-bold text-gray-600 uppercase tracking-wider"
                      >
                        Registro
                      </th>
                      <th
                        scope="col"
                        className="px-5 py-3.5 text-xs font-bold text-gray-600 uppercase tracking-wider text-right"
                      >
                        Acción
                      </th>
                    </tr>
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-100">
                    {cargandoActivos && listaActivos.length === 0 ? (
                      <SkeletonTable soloFilas columnas={7} filas={6} />
                    ) : activosFiltrados.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-6 py-12 text-center">
                          <FiBox
                            className="w-8 h-8 text-gray-500 mx-auto mb-2"
                            aria-hidden="true"
                          />
                          <p className="text-sm font-semibold text-gray-800">
                            {hayFiltrosActivos
                              ? 'No se encontraron activos que coincidan con tu búsqueda'
                              : 'No hay activos registrados para mostrar trazabilidad'}
                          </p>
                          <p className="text-xs text-gray-600 mt-1">
                            {hayFiltrosActivos
                              ? 'Prueba ajustando el término de búsqueda o limpiando los filtros.'
                              : 'Cuando existan equipos en el inventario institucional podrás consultar aquí su historial.'}
                          </p>
                          {hayFiltrosActivos && (
                            <button
                              type="button"
                              onClick={handleLimpiarFiltrosLista}
                              className="mt-3 inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-primary bg-primary-50 hover:bg-primary-100 rounded-lg border border-primary-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                            >
                              Limpiar filtros
                            </button>
                          )}
                        </td>
                      </tr>
                    ) : (
                      activosFiltrados.map((item) => (
                        <tr
                          key={item.uuid || item.id}
                          onClick={() => handleSeleccionarActivo(item.id)}
                          className="hover:bg-primary-50/40 transition-colors cursor-pointer"
                        >
                          <td className="px-5 py-3.5">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-9 h-9 rounded-lg bg-primary-50 text-primary flex items-center justify-center shrink-0">
                                <FiBox className="w-4 h-4" aria-hidden="true" />
                              </div>
                              <div className="min-w-0">
                                <div className="text-sm font-semibold text-gray-900 truncate max-w-xs">
                                  {item.nombre}
                                </div>
                                {(item.modelo || item.numeroSerie) && (
                                  <div className="text-xs text-gray-600 font-mono truncate max-w-xs">
                                    {[
                                      item.modelo,
                                      item.numeroSerie ? `N/S: ${item.numeroSerie}` : '',
                                    ]
                                      .filter(Boolean)
                                      .join(' • ')}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="px-5 py-3.5 whitespace-nowrap">
                            <span className="font-mono text-xs font-bold text-primary bg-primary-50 px-2 py-0.5 rounded-md border border-primary-200">
                              {item.codigoQr || item.id}
                            </span>
                          </td>
                          <td className="px-5 py-3.5 whitespace-nowrap">
                            <span className="text-xs font-semibold px-2 py-0.5 bg-gray-100 text-gray-700 rounded-md border border-gray-200">
                              {item.categoria}
                            </span>
                          </td>
                          <td className="px-5 py-3.5 text-xs text-gray-700 max-w-[180px] truncate">
                            {item.ubicacion}
                          </td>
                          <td className="px-5 py-3.5 whitespace-nowrap">
                            <StatusBadge status={item.estado} />
                          </td>
                          <td className="px-5 py-3.5 whitespace-nowrap text-xs text-gray-600 font-mono">
                            {formatearFechaChile(item.fechaRegistro, {}, 'N/D')}
                          </td>
                          <td className="px-5 py-3.5 whitespace-nowrap text-right">
                            <button
                              type="button"
                              onClick={(evento) => {
                                evento.stopPropagation();
                                handleSeleccionarActivo(item.id);
                              }}
                              aria-label={`Ver trazabilidad de ${item.nombre}`}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-primary bg-primary-50 hover:bg-primary hover:text-white border border-primary-200 rounded-lg transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                            >
                              <span>Ver historial</span>
                              <FiArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {hayMasActivos && !cargandoActivos && (
                <div className="p-3 bg-gray-50/70 border-t border-gray-100 flex justify-center">
                  <button
                    type="button"
                    disabled={cargandoMasActivos}
                    onClick={() =>
                      void cargarCatalogoActivos({
                        pagina: paginaCatalogo + 1,
                        anexar: true,
                      })
                    }
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-gray-800 bg-white hover:bg-gray-100 border border-gray-300 rounded-lg shadow-2xs transition disabled:opacity-60 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <FiRefreshCw
                      className={`w-3.5 h-3.5 ${cargandoMasActivos ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{cargandoMasActivos ? 'Cargando más activos...' : 'Cargar más activos'}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* MODO 2: DETALLE Y TIMELINE DEL ACTIVO SELECCIONADO                  */}
      {/* =================================================================== */}
      {activoEfectivo && (
        <>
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

          {errorTrazabilidad && (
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
                  <p className="text-xs text-red-800">{errorTrazabilidad}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleVolverALista}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-white hover:bg-gray-50 text-gray-800 border border-gray-300 text-xs font-semibold transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <FiArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Volver</span>
                </button>
                <button
                  type="button"
                  onClick={handleRefrescar}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-bold shadow-xs transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 focus-visible:ring-offset-1"
                >
                  <FiRefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Reintentar</span>
                </button>
              </div>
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
                      Modelo: {activo.modelo || 'N/D'} • N/S:{' '}
                      {activo.numeroSerie || activo.numero_serie || 'N/D'}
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
                    <span className="text-gray-600 block text-[10px] uppercase font-bold">
                      Ubicación
                    </span>
                    <span className="font-semibold text-gray-800">{activo.ubicacion}</span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <FiCalendar className="text-gray-500 w-4 h-4 flex-shrink-0" aria-hidden="true" />
                  <div className="truncate">
                    <span className="text-gray-600 block text-[10px] uppercase font-bold">
                      Fecha de Registro
                    </span>
                    <span className="font-semibold text-gray-800">
                      {formatearFechaChile(activo.fechaRegistro, {}, 'N/D')}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <FiBox className="text-gray-500 w-4 h-4 flex-shrink-0" aria-hidden="true" />
                  <div className="truncate">
                    <span className="text-gray-600 block text-[10px] uppercase font-bold">
                      Categoría
                    </span>
                    <span className="font-semibold text-gray-800">{activo.categoria}</span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <FiActivity className="text-gray-500 w-4 h-4 flex-shrink-0" aria-hidden="true" />
                  <div className="truncate">
                    <span className="text-gray-600 block text-[10px] uppercase font-bold">
                      Estado Operativo
                    </span>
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
                  <p className="text-[11px] font-bold text-gray-600 uppercase tracking-wider">
                    Hitos Totales
                  </p>
                  <p className="text-2xl font-bold text-gray-900 font-mono mt-0.5">
                    {resumen.totalHitos}
                  </p>
                </div>
                <div className="w-9 h-9 rounded-xl bg-gray-100 text-gray-700 flex items-center justify-center">
                  <FiClock className="w-4 h-4" aria-hidden="true" />
                </div>
              </div>

              <div className="bg-rose-50/70 p-4 rounded-xl border border-rose-200 shadow-2xs flex items-center justify-between">
                <div>
                  <p className="text-[11px] font-bold text-rose-800 uppercase tracking-wider">
                    Fallos Registrados
                  </p>
                  <p className="text-2xl font-bold text-rose-950 font-mono mt-0.5">
                    {resumen.totalFallos}
                  </p>
                </div>
                <div className="w-9 h-9 rounded-xl bg-rose-200/80 text-rose-800 flex items-center justify-center">
                  <FiAlertTriangle className="w-4 h-4" aria-hidden="true" />
                </div>
              </div>

              <div className="bg-primary-50/70 p-4 rounded-xl border border-primary-200 shadow-2xs flex items-center justify-between">
                <div>
                  <p className="text-[11px] font-bold text-primary uppercase tracking-wider">
                    Mantenimientos
                  </p>
                  <p className="text-2xl font-bold text-primary-950 font-mono mt-0.5">
                    {resumen.totalMantenimientos}
                  </p>
                </div>
                <div className="w-9 h-9 rounded-xl bg-primary-200/80 text-primary flex items-center justify-center">
                  <FiTool className="w-4 h-4" aria-hidden="true" />
                </div>
              </div>

              <div className="bg-emerald-50/70 p-4 rounded-xl border border-emerald-200 shadow-2xs flex items-center justify-between">
                <div>
                  <p className="text-[11px] font-bold text-emerald-800 uppercase tracking-wider">
                    Resoluciones
                  </p>
                  <p className="text-2xl font-bold text-emerald-950 font-mono mt-0.5">
                    {resumen.totalResoluciones}
                  </p>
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
                <div
                  role="group"
                  aria-label="Filtrar hitos de trazabilidad"
                  className="flex items-center gap-2 flex-wrap"
                >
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
        </>
      )}
    </div>
  );
};

export default Trazabilidad;
