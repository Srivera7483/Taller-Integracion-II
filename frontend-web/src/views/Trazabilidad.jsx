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
  obtenerCatalogoActivosResumen,
} from '../services/trazabilidadService';

const ETIQUETAS_ESTADO_ACTIVO = {
  OPERATIVO: 'Operativo',
  EN_REVISION: 'En Revision',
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

  // Activo actual (prioriza param de ruta, luego query param, o por defecto el primer activo de la semilla UCT)
  const activoInicial = idActivo || searchParams.get('id_activo') || 'UCT-PRJ-01';
  const [activoSeleccionado, setActivoSeleccionado] = useState(activoInicial);

  const [datosTrazabilidad, setDatosTrazabilidad] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [filtroTipo, setFiltroTipo] = useState('todos'); // 'todos' | 'fallo' | 'mantenimiento' | 'resolucion' | 'adquisicion'
  const [paginaActual, setPaginaActual] = useState(1);
  const limitePorPagina = 10;

  // Lista base combinando los activos institucionales de seed.cjs y el catálogo de respaldo
  const [listaActivos, setListaActivos] = useState(() => {
    const baseSeed = [
      { id: 'UCT-PRJ-01', nombre: 'Proyector Epson PowerLite' },
      { id: 'UCT-PC-01', nombre: 'Computador Dell OptiPlex' },
      { id: 'UCT-SW-01', nombre: 'Switch Cisco Catalyst' },
    ];
    const respaldo = obtenerCatalogoActivosResumen();
    const vistos = new Set(baseSeed.map((a) => a.id));
    return [...baseSeed, ...respaldo.filter((r) => !vistos.has(r.id))];
  });

  const puedeReportarFalla = hasPermission('incidencias:crear');

  useEffect(() => {
    const paramActual = idActivo || searchParams.get('id_activo');
    if (paramActual && paramActual !== activoSeleccionado) {
      setActivoSeleccionado(paramActual);
    }
  }, [idActivo, searchParams, activoSeleccionado]);

  useEffect(() => {
    let cancelado = false;
    try {
      const token =
        localStorage.getItem('token') || localStorage.getItem('accessToken');
      const envUrl =
        import.meta.env.VITE_API_GATEWAY_URL ||
        import.meta.env.VITE_API_URL ||
        'http://localhost:3000/api/v1';
      const base = envUrl.replace(/\/+$/, '');
      const url = base.endsWith('/v1')
        ? `${base}/activos?limit=50`
        : `${base}/v1/activos?limit=50`;

      fetch(url, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((json) => {
          if (cancelado || !Array.isArray(json?.datos) || json.datos.length === 0) {
            return;
          }
          const reales = json.datos.map((a) => ({
            id: a.codigoQr || a.codigo_qr || a.id,
            uuid: a.id,
            nombre: a.nombre,
          }));
          setListaActivos((prev) => {
            const vistos = new Set(reales.map((x) => x.id));
            return [...reales, ...prev.filter((p) => !vistos.has(p.id))];
          });
        })
        .catch(() => { });
    } catch {
      // Ignorar errores de parseo local
    }

    return () => {
      cancelado = true;
    };
  }, []);

  const cargarDatos = useCallback(async () => {
    setCargando(true);
    try {
      const resp = await obtenerTrazabilidadActivoApi(activoSeleccionado, {
        page: paginaActual,
        limit: limitePorPagina,
        tipoFiltro: filtroTipo,
      });

      if (resp.ok) {
        setDatosTrazabilidad(resp.data);
        const qrResuelto = resp.data?.activo?.codigoQr;
        if (qrResuelto && qrResuelto !== activoSeleccionado) {
          const coincideEnLista = listaActivos.some((item) => item.id === qrResuelto);
          if (coincideEnLista) {
            setActivoSeleccionado(qrResuelto);
          }
        }
      }
    } catch {
      showToast(
        'No fue posible cargar el historial de trazabilidad del activo',
        'error'
      );
    } finally {
      setCargando(false);
    }
  }, [activoSeleccionado, paginaActual, filtroTipo, showToast, listaActivos]);

  useEffect(() => {
    cargarDatos();
  }, [cargarDatos]);

  const handleCambiarActivo = (nuevoId) => {
    setActivoSeleccionado(nuevoId);
    setPaginaActual(1);
    setSearchParams({ id_activo: nuevoId });
  };

  const activo = datosTrazabilidad?.activo;
  const resumen = datosTrazabilidad?.resumenEstadistico;

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* 1. Encabezado de la Vista y Selector Rápido de Activo */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-5 rounded-xl border border-gray-200 shadow-2xs">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 rounded-lg bg-primary-50 text-primary">
              <FiActivity className="w-5 h-5" />
            </span>
            <h2 className="text-xl font-bold text-gray-900 tracking-tight">
              Trazabilidad y Ciclo de Vida del Activo
            </h2>
          </div>
          <p className="text-xs text-gray-500 mt-1 max-w-2xl">
            Historial consolidado de incidencias históricas, reparaciones realizadas y
            cambios de estado.
          </p>
        </div>

        {/* Selector de Activo y Botón Refrescar */}
        <div className="flex items-center flex-wrap gap-2.5">
          <div className="relative">
            <label htmlFor="selector-activo-trazabilidad" className="sr-only">
              Seleccionar activo para consultar trazabilidad
            </label>
            <select
              id="selector-activo-trazabilidad"
              aria-label="Seleccionar activo para consultar trazabilidad"
              value={activoSeleccionado}
              onChange={(e) => handleCambiarActivo(e.target.value)}
              className="px-3 py-2 text-xs font-semibold bg-gray-50 border border-gray-300 rounded-lg text-gray-800 focus:ring-2 focus:ring-primary/20 focus:border-primary focus:outline-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring transition shadow-2xs pr-8"
            >
              {listaActivos.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.id} - {item.nombre}
                </option>
              ))}
            </select>
          </div>

          {/* Botón de Refrescar */}
          <button
            type="button"
            onClick={cargarDatos}
            title="Refrescar trazabilidad"
            aria-label="Refrescar trazabilidad"
            className="p-2 text-gray-500 hover:text-gray-800 hover:bg-gray-100 rounded-lg transition border border-gray-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring"
          >
            <FiRefreshCw
              className={`w-4 h-4 ${cargando ? 'animate-spin' : ''}`}
            />
          </button>
        </div>
      </div>

      {/* 2. Tarjeta Resumen del Activo Seleccionado */}
      {activo && (
        <div className="bg-white rounded-xl p-5 border border-gray-200 shadow-2xs space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start gap-4">
              <div className="w-14 h-14 rounded-xl bg-primary text-white flex items-center justify-center shadow-md shadow-primary/20 flex-shrink-0">
                <FiBox className="w-7 h-7" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono text-xs font-bold text-primary bg-primary-50 px-2 py-0.5 rounded-lg border border-primary-200">
                    {activo.codigoQr || activo.id}
                  </span>
                  <span className="text-xs font-semibold px-2 py-0.5 bg-gray-100 text-gray-700 rounded-lg border border-gray-200">
                    {activo.categoria}
                  </span>
                  <StatusBadge status={activo.estadoActual} />
                </div>
                <h3 className="text-lg font-bold text-gray-900 mt-1 break-words">
                  {activo.nombre}
                </h3>
                <p className="text-xs text-gray-500 font-mono mt-0.5 break-words">
                  Modelo: {activo.modelo} • N/S: {activo.numeroSerie}
                </p>
              </div>
            </div>

            {/* Acción Rápida: Reportar Nueva Falla sobre este equipo (solo roles con incidencias:crear) */}
            {puedeReportarFalla && (
              <div className="flex items-center gap-2 flex-shrink-0">
                <Link
                  to={`/incidencias/nueva?id_activo=${encodeURIComponent(
                    activo.id
                  )}`}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200 rounded-xl hover:bg-rose-100 hover:text-rose-800 transition shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <FiAlertTriangle
                    className="w-4 h-4 text-rose-600"
                    aria-hidden="true"
                  />
                  <span>Reportar Falla en este Activo</span>
                </Link>
              </div>
            )}
          </div>

          {/* Franja de Metadatos oficiales del Activo (Esquema ms-activos / OpenAPI) */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-gray-100 text-xs text-gray-600">
            <div className="flex items-center gap-2">
              <FiMapPin
                className="text-gray-500 w-4 h-4 flex-shrink-0"
                aria-hidden="true"
              />
              <div className="truncate">
                <span className="text-gray-600 block text-[10px] uppercase font-bold">
                  Ubicación
                </span>
                <span className="font-semibold text-gray-800">
                  {activo.ubicacion}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <FiCalendar
                className="text-gray-500 w-4 h-4 flex-shrink-0"
                aria-hidden="true"
              />
              <div className="truncate">
                <span className="text-gray-600 block text-[10px] uppercase font-bold">
                  Fecha de Registro
                </span>
                <span className="font-semibold text-gray-800">
                  {activo.fechaRegistro
                    ? new Date(activo.fechaRegistro).toLocaleDateString()
                    : 'N/D'}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <FiBox
                className="text-gray-500 w-4 h-4 flex-shrink-0"
                aria-hidden="true"
              />
              <div className="truncate">
                <span className="text-gray-600 block text-[10px] uppercase font-bold">
                  Categoría
                </span>
                <span className="font-semibold text-gray-800">
                  {activo.categoria}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <FiActivity
                className="text-gray-500 w-4 h-4 flex-shrink-0"
                aria-hidden="true"
              />
              <div className="truncate">
                <span className="text-gray-600 block text-[10px] uppercase font-bold">
                  Estado Operativo
                </span>
                <span className="font-bold text-gray-900">
                  {formatearEstadoActivo(activo.estadoActual)}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 3. Tarjetas KPI de Resumen del Historial */}
      {resumen && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
          <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-2xs flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">
                Hitos Totales
              </p>
              <p className="text-2xl font-bold text-gray-900 font-mono mt-0.5">
                {resumen.totalHitos}
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-gray-100 text-gray-700 flex items-center justify-center">
              <FiClock className="w-4 h-4" />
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
              <FiAlertTriangle className="w-4 h-4" />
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
              <FiTool className="w-4 h-4" />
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
              <FiCheckCircle className="w-4 h-4" />
            </div>
          </div>
        </div>
      )}

      {/* 4. Línea de Tiempo del Ciclo de Vida */}
      <div className="space-y-4">
        {/* Barra de Filtros de Tipos de Eventos */}
        <div className="bg-white rounded-xl p-3 border border-gray-200 shadow-2xs flex items-center justify-between flex-wrap gap-2.5">
          <div
            role="group"
            aria-label="Filtrar hitos de trazabilidad"
            className="flex items-center gap-2 flex-wrap"
          >
            <span className="text-xs font-bold text-gray-600 uppercase tracking-wider flex items-center gap-1.5 mr-1">
              <FiFilter
                className="w-3.5 h-3.5 text-gray-500"
                aria-hidden="true"
              />
              Filtrar Hitos:
            </span>

            {/* Todos */}
            <button
              type="button"
              aria-pressed={filtroTipo === 'todos'}
              onClick={() => setFiltroTipo('todos')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${filtroTipo === 'todos'
                  ? 'bg-gray-900 text-white shadow-xs'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary`}
            >
              Todos ({resumen?.totalHitos || 0})
            </button>

            {/* Solo Fallos (Rojo) */}
            <button
              type="button"
              aria-pressed={filtroTipo === 'fallo'}
              onClick={() => setFiltroTipo('fallo')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all border cursor-pointer ${filtroTipo === 'fallo'
                  ? 'bg-rose-700 text-white border-rose-700 shadow-xs'
                  : 'bg-rose-50/70 text-rose-800 border-rose-200 hover:bg-rose-100'
                } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary`}
            >
              <FiAlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Fallos ({resumen?.totalFallos || 0})</span>
            </button>

            {/* Solo Mantenimientos (Azul) */}
            <button
              type="button"
              aria-pressed={filtroTipo === 'mantenimiento'}
              onClick={() => setFiltroTipo('mantenimiento')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all border cursor-pointer ${filtroTipo === 'mantenimiento'
                  ? 'bg-primary text-white border-primary shadow-xs'
                  : 'bg-primary-50/70 text-primary border-primary-200 hover:bg-primary-100'
                } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary`}
            >
              <FiTool className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Mantenimientos ({resumen?.totalMantenimientos || 0})</span>
            </button>

            {/* Solo Resoluciones (Verde) */}
            <button
              type="button"
              aria-pressed={filtroTipo === 'resolucion'}
              onClick={() => setFiltroTipo('resolucion')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all border cursor-pointer ${filtroTipo === 'resolucion'
                  ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs'
                  : 'bg-emerald-50/70 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary`}
            >
              <FiCheckCircle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Resoluciones ({resumen?.totalResoluciones || 0})</span>
            </button>
          </div>
        </div>

        {/* Componente Visual del Timeline Vertical */}
        <div className="bg-white rounded-xl p-5 sm:p-6 border border-gray-200 shadow-2xs">
          <TimelineActivo
            eventos={datosTrazabilidad?.trazabilidad || []}
            paginacion={datosTrazabilidad?.paginacion}
            onCambiarPagina={(nuevaPag) => setPaginaActual(nuevaPag)}
            cargando={cargando}
          />
        </div>
      </div>
    </div>
  );
};

export default Trazabilidad;