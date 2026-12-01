import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import StatusBadge from '../components/StatusBadge';
import StatusFilter from '../components/StatusFilter';
import SkeletonTable from '../components/SkeletonTable';
import ModalCierreMantenimiento from '../components/ModalCierreMantenimiento';
import BotonExportarExcel from '../components/BotonExportarExcel';
import { getAccessToken, hasPermission } from '../services/authService';
import { useWebSocket } from '../hooks/useWebSocket';
import {
  aplicarActualizacionIncidenciaEnVivo,
  aplicarNuevaIncidenciaEnVivo,
} from '../utils/realtimeIncidencias';
import {
  construirSugerenciasIncidencias,
  normalizarTextoBusqueda,
} from '../utils/incidenciasAutocompletado';
import { formatearFechaChile } from '../utils/fechaChile';
import {
  FiSearch,
  FiPlus,
  FiBox,
  FiClock,
  FiUser,
  FiUserCheck,
  FiCheckCircle,
  FiLock,
  FiExternalLink,
  FiX,
  FiFileText,
} from 'react-icons/fi';
import { useToast } from '../context/ToastContext';
import api from '../services/api';
import { guardarOrdenesOffline, obtenerOrdenesOffline } from '../services/storage/offlineDb';
import {
  CATALOGO_ESTADOS_INCIDENCIA,
  ESTADOS_INCIDENCIA_ID,
  esEstadoResueltoOCerrado,
  obtenerIdEstadoIncidencia,
  obtenerNombreEstadoCanonico,
} from '../constants/estadosIncidencia.js';

const Incidencias = () => {
  const { showToast } = useToast();
  
  // Estados para datos reales de la BD
  const [incidencias, setIncidencias] = useState([]);
  const [mapaActivos, setMapaActivos] = useState({});
  const [totalGlobal, setTotalGlobal] = useState(null);
  const [loading, setLoading] = useState(true);
  const [terminoBusqueda, setTerminoBusqueda] = useState('');
  const [autocompletadoAbierto, setAutocompletadoAbierto] = useState(false);
  const [indiceSugerenciaActiva, setIndiceSugerenciaActiva] = useState(-1);
  const contenedorBuscadorRef = useRef(null);
  const montadoRef = useRef(true);
  const [filtroAlcance, setFiltroAlcance] = useState('Todas');
  const [filtroEstado, setFiltroEstado] = useState('Todos');
  const [filtroPrioridad, setFiltroPrioridad] = useState('Todas');
  
  // Estado para el modal de cierre / rechazo de mantenimiento
  const [ordenSeleccionadaParaCierre, setOrdenSeleccionadaParaCierre] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  // Obtener el rol y datos del usuario actual desde localStorage
  const obtenerUsuarioActual = () => {
    try {
      const usuarioStr = localStorage.getItem('usuario');
      if (!usuarioStr) return null;
      return JSON.parse(usuarioStr);
    } catch {
      return null;
    }
  };

  const usuarioAutenticado = obtenerUsuarioActual();
  const idUsuarioActual =
    usuarioAutenticado?.id_usuario ||
    usuarioAutenticado?.id ||
    usuarioAutenticado?.userId ||
    usuarioAutenticado?.sub ||
    null;
  const nombreUsuarioActual = `${usuarioAutenticado?.nombre || ''} ${usuarioAutenticado?.apellido || ''}`.trim();
  const puedeCrearIncidencias = hasPermission('incidencias:crear');
  const puedeAsignar = hasPermission('ordenes:asignar');
  const puedeExportar = hasPermission('reportes:exportar');
  const puedeResolver = hasPermission('incidencias:resolver');

  const esUuid = (valor) =>
    typeof valor === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(valor);

  const obtenerNombreTecnicoReal = (inc) => {
    if (esIncidenciaAsignadaAMi(inc) && nombreUsuarioActual) {
      return nombreUsuarioActual;
    }
    const candidato =
      inc.nombre_tecnico ||
      inc.orden_trabajo?.nombre_tecnico ||
      inc.tecnico_asignado ||
      null;
    if (!candidato) {
      return inc.id_tecnico ? `ID ${inc.id_tecnico.substring(0, 8)}` : null;
    }
    return esUuid(candidato) ? `ID ${candidato.substring(0, 8)}` : candidato;
  };

  const esIncidenciaAsignadaAMi = (inc) => {
    const idTecnicoOrden =
      inc.orden_trabajo?.id_tecnico ?? inc.id_tecnico ?? null;

    return Boolean(
      idUsuarioActual &&
      idTecnicoOrden &&
      String(idTecnicoOrden).toLowerCase() ===
        String(idUsuarioActual).toLowerCase()
    );
  };

  const esIncidenciaReportadaPorMi = (incidencia) => {
    const idReportante = incidencia?.id_reportante ?? null;

    return Boolean(
      idUsuarioActual &&
      idReportante &&
      String(idReportante).toLowerCase() ===
        String(idUsuarioActual).toLowerCase()
    );
  };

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

  const normalizarPrioridad = (valor) => {
    const crudo =
      typeof valor === 'string'
        ? valor
        : valor?.nombre_prioridad || valor?.nombre || '';
    const limpio = String(crudo)
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    if (limpio === 'critica' || limpio === 'alta' || limpio === 'media' || limpio === 'baja') {
      return limpio;
    }
    return 'sin_clasificar';
  };

  const formatearEtiquetaPrioridad = (valor) => {
    const p = normalizarPrioridad(valor);
    if (p === 'critica') return 'CRÍTICA';
    if (p === 'alta') return 'ALTA';
    if (p === 'media') return 'MEDIA';
    if (p === 'baja') return 'BAJA';
    return 'SIN CLASIFICAR';
  };

  const cargarIncidenciasReales = useCallback(async ({ silent = false } = {}) => {
    if (!getAccessToken()) {
      return;
    }
    try {
      if (!silent) {
        setLoading(true);
      }
      const params = { limite: 50 };
      if (filtroPrioridad !== 'Todas' && filtroPrioridad !== 'sin_clasificar') {
        params.prioridad = filtroPrioridad;
      }
      if (filtroAlcance === 'Mis Asignadas' && idUsuarioActual) {
        params.id_tecnico = idUsuarioActual;
      } else if (filtroAlcance === 'Reportadas por mí' && idUsuarioActual) {
        params.id_reportante = idUsuarioActual;
      }

      const sinFiltrosActivos =
        filtroPrioridad === 'Todas' &&
        filtroAlcance === 'Todas' &&
        filtroEstado === 'Todos';

      const [response, resumenResp] = await Promise.all([
        api.get('/incidencias', { params }),
        sinFiltrosActivos
          ? api.get('/incidencias/resumen').catch(() => null)
          : Promise.resolve(null),
      ]);
      if (!montadoRef.current || !getAccessToken()) {
        return;
      }
      const datos = response.data?.datos || response.data?.data || response.data || [];
      const lista = Array.isArray(datos) ? datos : [];
      setIncidencias(lista);
      if (
        !response.fromOfflineCache &&
        lista.length > 0 &&
        sinFiltrosActivos
      ) {
        void guardarOrdenesOffline(lista).catch(() => {});
      }
      if (resumenResp?.data && typeof resumenResp.data.total === 'number') {
        setTotalGlobal(Math.max(resumenResp.data.total, lista.length));
      } else if (sinFiltrosActivos) {
        setTotalGlobal(lista.length);
      } else {
        setTotalGlobal(null);
      }
    } catch (error) {
      const sesionCerradaOCancelada =
        !montadoRef.current ||
        !getAccessToken() ||
        error?.response?.status === 401 ||
        error?.code === 'ERR_CANCELED' ||
        error?.name === 'CanceledError';
      if (sesionCerradaOCancelada) {
        return;
      }
      // TAL-195 Criterio 2: Si se pierde la conexión, lee las órdenes desde IndexedDB sin arrojar error
      const ordenesOffline = await obtenerOrdenesOffline().catch(() => []);
      if (!montadoRef.current || !getAccessToken()) {
        return;
      }
      if (ordenesOffline.length > 0) {
        setIncidencias(ordenesOffline);
        setTotalGlobal(ordenesOffline.length);
        return;
      }
      if (!silent) {
        console.error('Error obteniendo incidencias:', error);
        showToast('Error al conectar con la base de datos de incidencias', 'error');
      }
    } finally {
      if (!silent && montadoRef.current) {
        setLoading(false);
      }
    }
  }, [filtroPrioridad, filtroAlcance, filtroEstado, idUsuarioActual, showToast]);

  // TAL-187: Actualización reactiva en vivo (< 500ms, sin parpadeos ni pérdida de scroll o foco)
  useWebSocket(
    {
      onIncidenciaActualizada: (payload) => {
        const idInc = payload?.id_incidencia || payload?.id;
        setIncidencias((prev) => aplicarActualizacionIncidenciaEnVivo(prev, payload).lista);
        marcarFilaDestacada(idInc);
        void cargarIncidenciasReales({ silent: true });
      },
      onNuevaIncidencia: (payload) => {
        const idInc = payload?.id_incidencia || payload?.id;
        setIncidencias((prev) => {
          const { lista, esNueva } = aplicarNuevaIncidenciaEnVivo(prev, payload);
          if (esNueva) {
            setTotalGlobal((totPrev) => (typeof totPrev === 'number' ? totPrev + 1 : lista.length));
          }
          return lista;
        });
        marcarFilaDestacada(idInc);
        void cargarIncidenciasReales({ silent: true });
      },
    },
    { salas: ['incidencias', 'coordinadores'] },
  );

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

  useEffect(() => {
    void cargarIncidenciasReales();
    const handleIncidenciaCreada = () => {
      void cargarIncidenciasReales({ silent: true });
    };
    window.addEventListener('incidencia-creada', handleIncidenciaCreada);
    window.addEventListener('offline-sync-completed', handleIncidenciaCreada);
    return () => {
      window.removeEventListener('incidencia-creada', handleIncidenciaCreada);
      window.removeEventListener('offline-sync-completed', handleIncidenciaCreada);
    };
  }, [cargarIncidenciasReales]);

  const getNombreEstado = (estado) => obtenerNombreEstadoCanonico(estado);

  const conteosPorEstadoId = incidencias.reduce((acumulador, incidencia) => {
    const idEstado = obtenerIdEstadoIncidencia(incidencia.estado);
    acumulador[idEstado] = (acumulador[idEstado] || 0) + 1;
    return acumulador;
  }, {});

  const incidenciasPorPrioridad = incidencias.filter((inc) => {
    if (filtroPrioridad === 'Todas') return true;
    return normalizarPrioridad(inc.prioridad) === normalizarPrioridad(filtroPrioridad);
  });

  const counts = incidenciasPorPrioridad.reduce(
    (acc, inc) => {
      acc['Todas'] = (acc['Todas'] || 0) + 1;

      if (esIncidenciaReportadaPorMi(inc)) {
        acc['Reportadas por mí'] = (acc['Reportadas por mí'] || 0) + 1;
      }

      if (esIncidenciaAsignadaAMi(inc)) {
        acc['Mis Asignadas'] = (acc['Mis Asignadas'] || 0) + 1;
      }
      return acc;
    },
    {
      Todas: 0,
      'Reportadas por mí': 0,
      'Mis Asignadas': 0,
    },
  );

  if (
    filtroPrioridad === 'Todas' &&
    filtroAlcance === 'Todas' &&
    filtroEstado === 'Todos' &&
    typeof totalGlobal === 'number' &&
    totalGlobal > counts.Todas
  ) {
    counts.Todas = totalGlobal;
  }

  // Filtrado reactivo en tiempo real
  const { sugerenciasActivos, sugerenciasTitulos, listaPlana: sugerenciasAutocompletado } = useMemo(
    () =>
      construirSugerenciasIncidencias({
        terminoBusqueda,
        incidencias,
        mapaActivos,
      }),
    [terminoBusqueda, incidencias, mapaActivos],
  );

  const mostrarDesplegableSugerencias =
    autocompletadoAbierto && sugerenciasAutocompletado.length > 0;

  useEffect(() => {
    const cerrarAlHacerClicFuera = (evento) => {
      if (
        contenedorBuscadorRef.current &&
        !contenedorBuscadorRef.current.contains(evento.target)
      ) {
        setAutocompletadoAbierto(false);
        setIndiceSugerenciaActiva(-1);
      }
    };

    document.addEventListener('mousedown', cerrarAlHacerClicFuera);
    return () => document.removeEventListener('mousedown', cerrarAlHacerClicFuera);
  }, []);

  const seleccionarSugerencia = (sugerencia) => {
    setTerminoBusqueda(sugerencia.valorBusqueda);
    setAutocompletadoAbierto(false);
    setIndiceSugerenciaActiva(-1);
  };

  const manejarTecladoBuscador = (evento) => {
    if (!mostrarDesplegableSugerencias) {
      if (evento.key === 'Escape' && autocompletadoAbierto) {
        setAutocompletadoAbierto(false);
      }
      return;
    }

    if (evento.key === 'ArrowDown') {
      evento.preventDefault();
      setIndiceSugerenciaActiva((indiceActual) =>
        indiceActual + 1 >= sugerenciasAutocompletado.length ? 0 : indiceActual + 1,
      );
    } else if (evento.key === 'ArrowUp') {
      evento.preventDefault();
      setIndiceSugerenciaActiva((indiceActual) =>
        indiceActual <= 0 ? sugerenciasAutocompletado.length - 1 : indiceActual - 1,
      );
    } else if (evento.key === 'Enter' && indiceSugerenciaActiva >= 0) {
      evento.preventDefault();
      const sugerenciaElegida = sugerenciasAutocompletado[indiceSugerenciaActiva];
      if (sugerenciaElegida) {
        seleccionarSugerencia(sugerenciaElegida);
      }
    } else if (evento.key === 'Escape') {
      evento.preventDefault();
      setAutocompletadoAbierto(false);
      setIndiceSugerenciaActiva(-1);
    }
  };

  const incidenciasFiltradas = incidencias.filter((inc) => {
    const texto = normalizarTextoBusqueda(terminoBusqueda);
    const idActivo = inc.id_activo || '';
    const activoCatalogo = mapaActivos[idActivo];
    const nombreActivo = inc.nombre_activo || activoCatalogo?.nombre || '';
    const codigoQrActivo = inc.codigo_qr_activo || activoCatalogo?.codigoQr || '';
    const nombreTecnico = obtenerNombreTecnicoReal(inc) || '';
    const idInc = inc.id_incidencia || '';

    const coincideTitulo = normalizarTextoBusqueda(inc.titulo).includes(texto);
    const coincideActivo =
      normalizarTextoBusqueda(idActivo).includes(texto) ||
      normalizarTextoBusqueda(nombreActivo).includes(texto) ||
      normalizarTextoBusqueda(codigoQrActivo).includes(texto);
    const coincideTecnico = normalizarTextoBusqueda(nombreTecnico).includes(texto);
    const coincideId = normalizarTextoBusqueda(idInc).includes(texto);

    const matchBusqueda = !texto || coincideTitulo || coincideActivo || coincideTecnico || coincideId;

    let matchAlcance = true;
    if (filtroAlcance === 'Reportadas por mí') {
      matchAlcance = esIncidenciaReportadaPorMi(inc);
    } else if (filtroAlcance === 'Mis Asignadas') {
      matchAlcance = esIncidenciaAsignadaAMi(inc);
    }

    const idEstadoIncidencia = obtenerIdEstadoIncidencia(inc.estado);
    const matchEstado =
      filtroEstado === 'Todos' || idEstadoIncidencia === Number(filtroEstado);

    const prioEfectiva = normalizarPrioridad(inc.prioridad);
    const matchPrioridad =
      filtroPrioridad === 'Todas' || prioEfectiva === normalizarPrioridad(filtroPrioridad);

    return matchBusqueda && matchAlcance && matchEstado && matchPrioridad;
  });

  const getPriorityStyle = (prioridad) => {
    const p = normalizarPrioridad(prioridad);
    if (p === 'critica') return 'text-purple-800 bg-purple-100 border-purple-300';
    if (p === 'alta') return 'text-red-800 bg-red-50 border-red-200';
    if (p === 'media') return 'text-amber-800 bg-amber-50 border-amber-200';
    if (p === 'baja') return 'text-emerald-800 bg-emerald-50 border-emerald-200';
    return 'text-slate-700 bg-slate-100 border-slate-200';
  };

  const abrirModalParaIncidencia = (inc) => {
    // Tomar explícitamente la orden más reciente (índice 0 o la que viene en orden_trabajo)
    const ordenVigente = inc.orden_trabajo || inc.ordenes_trabajo?.[0] || inc;

    setOrdenSeleccionadaParaCierre({
      id_orden: ordenVigente.id_orden || inc.id_orden,
      incidencia_id: inc.id_incidencia,
      id_incidencia: inc.id_incidencia,
      id_tecnico: ordenVigente.id_tecnico || inc.id_tecnico,
      id_tecnico_asignado: ordenVigente.id_tecnico || inc.id_tecnico,
      nombre_tecnico: ordenVigente.nombre_tecnico || inc.nombre_tecnico,
      orden_trabajo: ordenVigente,
      ordenes_trabajo: inc.ordenes_trabajo || [],
      titulo: inc.titulo,
      id_activo: inc.id_activo,
      estado: getNombreEstado(inc.estado),
    });
    setIsModalOpen(true);
  };

  const handleCierreExitoso = () => {
    void cargarIncidenciasReales();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row justify-between items-stretch md:items-center gap-4">
        <div ref={contenedorBuscadorRef} className="relative flex-1 max-w-md">
          <FiSearch className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" aria-hidden="true" />
          <input
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={mostrarDesplegableSugerencias}
            aria-controls="lista-sugerencias-incidencias"
            aria-activedescendant={
              mostrarDesplegableSugerencias && indiceSugerenciaActiva >= 0
                ? `sugerencia-incidencia-${indiceSugerenciaActiva}`
                : undefined
            }
            value={terminoBusqueda}
            onFocus={() => setAutocompletadoAbierto(true)}
            onChange={(evento) => {
              setTerminoBusqueda(evento.target.value);
              setAutocompletadoAbierto(true);
              setIndiceSugerenciaActiva(-1);
            }}
            onKeyDown={manejarTecladoBuscador}
            placeholder="Buscar por título, ID o activo..."
            aria-label="Buscar incidencias por título, ID o activo"
            className={`w-full pl-10 ${terminoBusqueda ? 'pr-9' : 'pr-4'} py-2.5 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary/20 focus:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary outline-none transition-all text-sm bg-white shadow-2xs`}
          />
          {terminoBusqueda && (
            <button
              type="button"
              onClick={() => {
                setTerminoBusqueda('');
                setAutocompletadoAbierto(false);
                setIndiceSugerenciaActiva(-1);
              }}
              aria-label="Limpiar búsqueda de incidencias"
              title="Limpiar búsqueda"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-gray-500 hover:text-gray-800 hover:bg-gray-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <FiX className="w-4 h-4" aria-hidden="true" />
            </button>
          )}

          {mostrarDesplegableSugerencias && (
            <ul
              id="lista-sugerencias-incidencias"
              role="listbox"
              aria-label="Sugerencias de activos y títulos de incidencias"
              className="absolute z-30 mt-1.5 w-full bg-white border border-gray-200 rounded-xl shadow-lg overflow-hidden divide-y divide-gray-100 max-h-80 overflow-y-auto"
            >
              {sugerenciasActivos.length > 0 && (
                <li role="presentation" className="py-1.5">
                  <div className="px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-gray-600 bg-gray-50/70">
                    Activos
                  </div>
                  <ul role="group" aria-label="Activos">
                    {sugerenciasActivos.map((sugerencia, indiceLocal) => {
                      const esActiva = indiceSugerenciaActiva === indiceLocal;
                      return (
                        <li
                          key={sugerencia.clave}
                          id={`sugerencia-incidencia-${indiceLocal}`}
                          role="option"
                          aria-selected={esActiva}
                          onMouseDown={(evento) => {
                            evento.preventDefault();
                            seleccionarSugerencia(sugerencia);
                          }}
                          onMouseEnter={() => setIndiceSugerenciaActiva(indiceLocal)}
                          className={`px-3 py-2 cursor-pointer flex items-center gap-2.5 text-sm transition-colors ${
                            esActiva ? 'bg-primary-50 text-primary' : 'text-gray-800 hover:bg-gray-50'
                          }`}
                        >
                          <FiBox className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
                          <div className="min-w-0 flex-1">
                            <p className="font-semibold truncate">{sugerencia.etiquetaPrincipal}</p>
                            <p className="text-xs font-mono text-gray-600 truncate">
                              {sugerencia.etiquetaSecundaria}
                            </p>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </li>
              )}

              {sugerenciasTitulos.length > 0 && (
                <li role="presentation" className="py-1.5">
                  <div className="px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-gray-600 bg-gray-50/70">
                    Títulos de incidencias
                  </div>
                  <ul role="group" aria-label="Títulos de incidencias">
                    {sugerenciasTitulos.map((sugerencia, indiceLocal) => {
                      const indiceGlobal = sugerenciasActivos.length + indiceLocal;
                      const esActiva = indiceSugerenciaActiva === indiceGlobal;
                      return (
                        <li
                          key={sugerencia.clave}
                          id={`sugerencia-incidencia-${indiceGlobal}`}
                          role="option"
                          aria-selected={esActiva}
                          onMouseDown={(evento) => {
                            evento.preventDefault();
                            seleccionarSugerencia(sugerencia);
                          }}
                          onMouseEnter={() => setIndiceSugerenciaActiva(indiceGlobal)}
                          className={`px-3 py-2 cursor-pointer flex items-center gap-2.5 text-sm transition-colors ${
                            esActiva ? 'bg-primary-50 text-primary' : 'text-gray-800 hover:bg-gray-50'
                          }`}
                        >
                          <FiFileText className="w-4 h-4 text-gray-500 shrink-0" aria-hidden="true" />
                          <div className="min-w-0 flex-1">
                            <p className="font-medium truncate">{sugerencia.etiquetaPrincipal}</p>
                            <p className="text-xs text-gray-600 truncate">
                              {sugerencia.etiquetaSecundaria}
                            </p>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </li>
              )}
            </ul>
          )}
        </div>

        {(puedeAsignar || hasPermission('incidencias:crear')) && (
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            {puedeAsignar && (
              <Link
                to="/incidencias/asignar"
                className="btn-hover-subtle flex items-center justify-center gap-2 px-4 py-2.5 bg-primary-50 text-primary border border-primary-200 rounded-lg hover:bg-primary-100 transition-all font-semibold text-sm shadow-2xs min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <FiUserCheck className="w-4 h-4" aria-hidden="true" /> Asignar Técnico
              </Link>
            )}

            {hasPermission('incidencias:crear') && (
              <Link
                to="/incidencias/nueva"
                className="btn-hover-primary flex items-center justify-center gap-2 px-4 py-2.5 bg-primary hover:bg-primary-hover text-white rounded-lg font-semibold text-sm shadow-md min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                <FiPlus className="w-4 h-4" aria-hidden="true" /> Reportar Incidencia
              </Link>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="overflow-x-auto pb-2 -mx-4 px-4 sm:mx-0 sm:px-0">
          <StatusFilter
            options={[
              'Todas',
              ...(puedeCrearIncidencias ? ['Reportadas por mí'] : []),
              ...(puedeResolver ? ['Mis Asignadas'] : []),
            ]}
            activeFilter={filtroAlcance}
            onFilterChange={setFiltroAlcance}
            counts={counts}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3 self-end lg:self-center">
          <div className="flex items-center gap-2">
            <label htmlFor="filtro-estado-incidencias" className="text-xs font-semibold text-gray-600">
              Estado:
            </label>
            <select
              id="filtro-estado-incidencias"
              value={filtroEstado}
              onChange={(evento) => setFiltroEstado(evento.target.value)}
              className="text-xs font-semibold bg-white border border-gray-300 rounded-lg px-2.5 py-2 text-gray-700 focus:ring-2 focus:ring-primary/20 focus:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary outline-none cursor-pointer"
            >
              <option value="Todos">Todos los estados ({incidencias.length})</option>
              {CATALOGO_ESTADOS_INCIDENCIA.map((estadoItem) => (
                <option key={estadoItem.id_estado} value={String(estadoItem.id_estado)}>
                  {estadoItem.orden}. {estadoItem.nombre_estado} ({conteosPorEstadoId[estadoItem.id_estado] || 0})
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="filtro-prioridad-incidencias" className="text-xs font-semibold text-gray-600">
              Prioridad:
            </label>
            <select
              id="filtro-prioridad-incidencias"
              value={filtroPrioridad}
              onChange={(e) => setFiltroPrioridad(e.target.value)}
              className="text-xs font-semibold bg-white border border-gray-300 rounded-lg px-2.5 py-2 text-gray-700 focus:ring-2 focus:ring-primary/20 focus:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary outline-none cursor-pointer"
            >
              <option value="Todas">Todas</option>
              <option value="sin_clasificar">Sin clasificar</option>
              <option value="critica">Crítica</option>
              <option value="alta">Alta</option>
              <option value="media">Media</option>
              <option value="baja">Baja</option>
            </select>
          </div>
        </div>
      </div>

      <p className="sr-only" role="status" aria-live="polite">
        {loading
          ? 'Cargando incidencias...'
          : `Mostrando ${incidenciasFiltradas.length} incidencia${incidenciasFiltradas.length === 1 ? '' : 's'}`}
      </p>

      {/* Vista de Tarjetas (Móvil y Tablet Portrait) */}
      <div className="grid grid-cols-1 gap-4 md:hidden">
        {loading && incidencias.length === 0 ? (
          <SkeletonTable modo="tarjetas" filas={4} />
        ) : incidenciasFiltradas.length > 0 ? (
          incidenciasFiltradas.map((inc) => {
            const estadoTexto = getNombreEstado(inc.estado);
            const idTexto = inc.id_incidencia;
            const idOrdenVigente = inc.orden_trabajo?.id_orden || inc.ordenes_trabajo?.[0]?.id_orden || inc.id_orden || null;
            const nombreTecnicoReal = obtenerNombreTecnicoReal(inc);
            const activoCat = mapaActivos[inc.id_activo];
            const etiquetaActivo =
              inc.nombre_activo ||
              activoCat?.nombre ||
              inc.codigo_qr_activo ||
              activoCat?.codigoQr ||
              (inc.id_activo ? inc.id_activo.substring(0, 8) : 'Sin activo');
            const idEstadoInc = obtenerIdEstadoIncidencia(inc.estado);
            const esMio = esIncidenciaAsignadaAMi(inc);
            const estaCompletada = esEstadoResueltoOCerrado(idEstadoInc);
            const listaParaResolver = idEstadoInc === ESTADOS_INCIDENCIA_ID.EN_REPARACION;

            return (
              <div key={idTexto} className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 space-y-3">
                <div className="flex justify-between items-start gap-2">
                  <div>
                    <Link
                      to={`/incidencias/${idTexto}`}
                      className="font-mono text-xs font-bold text-primary hover:text-primary-hover hover:underline flex items-center gap-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      <span>{idTexto.substring(0, 13)}...</span>
                      <FiExternalLink className="w-3 h-3" aria-hidden="true" />
                    </Link>
                    <h2 className="font-semibold text-gray-900 mt-1 text-base">{inc.titulo}</h2>
                  </div>
                  <StatusBadge status={estadoTexto} />
                </div>

                {inc.descripcion && (
                  <p className="text-xs text-gray-600 line-clamp-2">{inc.descripcion}</p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-gray-100">
                  <div className="inline-flex items-center gap-1.5 font-mono text-xs px-2 py-1 bg-gray-50 text-gray-700 rounded-lg border border-gray-200">
                    <FiBox className="w-3 h-3" aria-hidden="true" />
                    {etiquetaActivo}
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${getPriorityStyle(inc.prioridad)}`}>
                    {formatearEtiquetaPrioridad(inc.prioridad)}
                  </span>
                </div>

                <div className="flex flex-col gap-2 pt-2 border-t border-gray-100 text-xs text-gray-600">
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5">
                      <FiUser className="w-3.5 h-3.5 text-gray-500" aria-hidden="true" />
                      <span className="font-medium text-gray-800">
                        {nombreTecnicoReal ? `Técnico: ${nombreTecnicoReal}` : 'Sin asignar'}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {idOrdenVigente && (puedeResolver || puedeAsignar) && (
                        <Link
                          to={`/ordenes/${encodeURIComponent(idOrdenVigente)}`}
                          className="px-2.5 py-1.5 bg-blue-50 text-blue-700 border border-blue-200 rounded-lg font-semibold text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                        >
                          Orden
                        </Link>
                      )}
                      {esMio && puedeResolver && listaParaResolver ? (
                        <button type="button" onClick={() => abrirModalParaIncidencia(inc)} className="px-3 py-1.5 bg-emerald-700 text-white rounded-lg font-bold text-xs flex items-center gap-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                          <FiCheckCircle className="w-3.5 h-3.5" aria-hidden="true" /> Resolver
                        </button>
                      ) : !estaCompletada && esMio && puedeResolver ? (
                        <Link to={`/incidencias/${idTexto}`} className="px-3 py-1.5 bg-primary-50 text-primary border border-primary-200 rounded-lg font-semibold text-xs flex items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                          Gestionar
                        </Link>
                      ) : null}

                      {puedeAsignar && !nombreTecnicoReal && !estaCompletada && (
                        <Link to={`/incidencias/asignar?incidenciaId=${idTexto}`} className="text-primary hover:text-primary-hover font-semibold rounded px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                          Asignar
                        </Link>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        ) : (
          <div className="p-8 text-center bg-white rounded-xl shadow-sm border border-gray-200">
            <p className="font-medium text-gray-600">No se encontraron incidencias</p>
          </div>
        )}
      </div>

      {/* Tabla de Incidencias (Escritorio) */}
      <div className="hidden md:block bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-gray-600">
            <thead className="bg-gray-50/80 text-gray-600 uppercase text-xs border-b border-gray-200">
              <tr>
                <th scope="col" className="px-6 py-3.5 font-semibold">ID / Asunto</th>
                <th scope="col" className="px-6 py-3.5 font-semibold">Activo</th>
                <th scope="col" className="px-6 py-3.5 font-semibold">Prioridad</th>
                <th scope="col" className="px-6 py-3.5 font-semibold">Estado</th>
                <th scope="col" className="px-6 py-3.5 font-semibold">Asignación</th>
                <th scope="col" className="px-6 py-3.5 font-semibold text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {loading && incidencias.length === 0 ? (
                <SkeletonTable soloFilas columnas={6} filas={6} />
              ) : incidenciasFiltradas.length > 0 ? (
                incidenciasFiltradas.map((inc) => {
                  const estadoTexto = getNombreEstado(inc.estado);
                  const idTexto = inc.id_incidencia;
                  const idOrdenVigente = inc.orden_trabajo?.id_orden || inc.ordenes_trabajo?.[0]?.id_orden || inc.id_orden || null;
                  const nombreTecnicoReal = obtenerNombreTecnicoReal(inc);
                  const activoCat = mapaActivos[inc.id_activo];
                  const nombreActivoResuelto = inc.nombre_activo || activoCat?.nombre || null;
                  const qrActivoResuelto = inc.codigo_qr_activo || activoCat?.codigoQr || null;
                  const etiquetaActivo =
                    nombreActivoResuelto ||
                    qrActivoResuelto ||
                    (inc.id_activo ? inc.id_activo.substring(0, 8) : null);
                  const idEstadoInc = obtenerIdEstadoIncidencia(inc.estado);
                  const esMio = esIncidenciaAsignadaAMi(inc);
                  const estaCompletada = esEstadoResueltoOCerrado(idEstadoInc);
                  const listaParaResolver = idEstadoInc === ESTADOS_INCIDENCIA_ID.EN_REPARACION;

                  const esDestacadaWs = Boolean(idTexto && filasRecientesWs[idTexto]);

                  return (
                    <tr
                      key={idTexto}
                      className={`hover:bg-gray-50/70 transition-colors duration-300 ${
                        esDestacadaWs ? 'bg-emerald-50/70' : ''
                      }`}
                    >
                      <td className="px-6 py-4">
                        <div className="flex flex-col">
                          <Link to={`/incidencias/${idTexto}`} className="font-mono text-xs font-bold text-primary hover:underline flex items-center gap-1 w-fit rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                            <span>{idTexto.substring(0, 13)}...</span> <FiExternalLink className="w-3 h-3" aria-hidden="true" />
                          </Link>
                          <span className="font-semibold text-gray-900 mt-0.5">{inc.titulo}</span>
                          {inc.descripcion && <span className="text-xs text-gray-600 line-clamp-1 mt-0.5">{inc.descripcion}</span>}
                        </div>
                      </td>

                      <td className="px-6 py-4">
                        {etiquetaActivo ? (
                          <div className="inline-flex flex-col gap-0.5 font-mono text-xs px-2.5 py-1 bg-gray-100 text-gray-800 rounded-lg border border-gray-200">
                            <span className="inline-flex items-center gap-1.5 font-sans font-medium text-gray-900">
                              <FiBox className="w-3.5 h-3.5 text-gray-600 flex-shrink-0" aria-hidden="true" /> {etiquetaActivo}
                            </span>
                            {qrActivoResuelto && nombreActivoResuelto && (
                              <span className="text-[10px] text-gray-700">{qrActivoResuelto}</span>
                            )}
                          </div>
                        ) : <span className="text-xs text-gray-600">N/A</span>}
                      </td>

                      <td className="px-6 py-4">
                        <span className={`inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold border ${getPriorityStyle(inc.prioridad)}`}>
                          {formatearEtiquetaPrioridad(inc.prioridad)}
                        </span>
                      </td>

                      <td className="px-6 py-4"><StatusBadge status={estadoTexto} /></td>

                      <td className="px-6 py-4">
                        <div className="flex flex-col text-xs text-gray-600">
                          <span className="flex items-center gap-1.5 text-gray-800 font-medium">
                            <FiUser className="w-3 h-3 text-gray-500" aria-hidden="true" />
                            <span>{nombreTecnicoReal ? `Técnico: ${nombreTecnicoReal}` : 'Sin asignar'}</span>
                            {puedeAsignar && !nombreTecnicoReal && !estaCompletada && (
                              <Link to={`/incidencias/asignar?incidenciaId=${idTexto}`} className="ml-1 text-[11px] text-primary hover:underline rounded px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Asignar</Link>
                            )}
                          </span>
                          <span className="flex items-center gap-1 text-gray-600 mt-0.5">
                            <FiClock className="w-3 h-3" aria-hidden="true" /> {formatearFechaChile(inc.fecha_creacion, {}, 'Reciente')}
                          </span>
                        </div>
                      </td>

                      <td className="px-6 py-4 text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          {idOrdenVigente && (puedeResolver || puedeAsignar) && (
                            <Link
                              to={`/ordenes/${encodeURIComponent(idOrdenVigente)}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-lg text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                              title="Abrir detalle de la Orden de Trabajo"
                            >
                              <span>Ver Orden</span>
                            </Link>
                          )}
                          {estaCompletada ? (
                            <Link to={`/incidencias/${idTexto}`} className="inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                              <FiCheckCircle className="w-3.5 h-3.5" aria-hidden="true" /> Ver Detalle
                            </Link>
                          ) : esMio && puedeResolver && listaParaResolver ? (
                            <button type="button" onClick={() => abrirModalParaIncidencia(inc)} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-bold shadow-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1">
                              <FiCheckCircle className="w-3.5 h-3.5" aria-hidden="true" /> Finalizar Tarea
                            </button>
                          ) : esMio && puedeResolver ? (
                            <Link to={`/incidencias/${idTexto}`} className="inline-flex items-center gap-1 px-3 py-1.5 bg-primary-50 hover:bg-primary-100 text-primary border border-primary-200 rounded-lg text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                              Gestionar
                            </Link>
                          ) : nombreTecnicoReal ? (
                            <span className="inline-flex items-center gap-1 text-[11px] text-gray-700 bg-gray-50 px-2.5 py-1.5 rounded-lg border border-gray-200">
                              <FiLock className="w-3 h-3" aria-hidden="true" /> De otro técnico
                            </span>
                          ) : <span className="text-xs text-gray-600 italic">Por asignar</span>}
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center text-gray-600">
                    <p className="font-medium">No se encontraron incidencias</p>
                    {(filtroPrioridad !== 'Todas' || filtroAlcance !== 'Todas' || filtroEstado !== 'Todos' || terminoBusqueda.trim()) && (
                      <button
                        type="button"
                        onClick={() => {
                          setFiltroPrioridad('Todas');
                          setFiltroAlcance('Todas');
                          setFiltroEstado('Todos');
                          setTerminoBusqueda('');
                        }}
                        className="mt-3 inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-primary bg-primary-50 hover:bg-primary-100 rounded-lg border border-primary-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        Limpiar filtros
                      </button>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {ordenSeleccionadaParaCierre && (
        <ModalCierreMantenimiento
          isOpen={isModalOpen}
          onClose={() => {
            setIsModalOpen(false);
            setOrdenSeleccionadaParaCierre(null);
          }}
          orden={ordenSeleccionadaParaCierre}
          tecnicoActual={usuarioAutenticado}
          onCierreExitoso={handleCierreExitoso}
        />
      )}

      {puedeExportar && <BotonExportarExcel variant="floating" />}
    </div>
  );
};

export default Incidencias;