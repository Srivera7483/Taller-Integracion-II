import React, { useState, useEffect, useContext } from 'react';
import {
  FiX,
  FiCheckCircle,
  FiClock,
  FiLayers,
  FiPlus,
  FiTrash2,
  FiShield,
  FiAlertTriangle,
  FiTool,
  FiCheck,
  FiBox,
  FiFileText,
  FiUser
} from 'react-icons/fi';
import { useToast } from '../context/ToastContext';
import NetworkStatusContext from '../context/NetworkStatusContext';
import OfflineActionModal, { ACTION_TYPES } from './OfflineActionModal';
import api from '../services/api';
import { hasPermission } from '../services/authService';
import { encolarAccionSincronizable } from '../services/sync/syncManager';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { ESTADOS_INCIDENCIA_ID } from '../constants/estadosIncidencia.js';

const MATERIALES_FRECUENTES = [
  'Cable UTP Cat 6 (mts)',
  'Conectores RJ45 (pack)',
  'Pasta Térmica',
  'Patch Cord 2m',
  'Disco SSD 500GB',
  'Memoria RAM 8GB',
  'Fusible 10A',
  'Cinta Aislante 3M',
  'Tornillería estándar',
  'Limpiador de Contactos'
];

const BOTON_STEPPER_HORAS_CLASE =
  'w-12 h-12 bg-white hover:bg-gray-100 active:bg-gray-200 text-gray-800 rounded-lg flex items-center justify-center font-bold text-lg border border-gray-200 shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring transition-colors disabled:opacity-40 cursor-pointer';

const ModalCierreMantenimiento = ({
  isOpen,
  onClose,
  orden,
  tecnicoActual,
  onCierreExitoso
}) => {
  const { showToast } = useToast();

  const [resolucion, setResolucion] = useState('');
  const [horasInvertidas, setHorasInvertidas] = useState(1.5);
  const [materialesUsados, setMaterialesUsados] = useState([]);
  const [nuevoMaterialTexto, setNuevoMaterialTexto] = useState('');
  const [cantidadMaterial, setCantidadMaterial] = useState(1);
  const [sinMateriales, setSinMateriales] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorValidacion, setErrorValidacion] = useState(null);

  const [isOfflineModalOpen, setIsOfflineModalOpen] = useState(false);
  const networkContext = useContext(NetworkStatusContext);
  const isOnline = networkContext?.isOnline ?? (typeof navigator !== 'undefined' ? navigator.onLine : true);
  const isServerReachable = networkContext?.isServerReachable ?? (typeof navigator !== 'undefined' ? navigator.onLine : true);

  const dialogRef = useFocusTrap(Boolean(isOpen && orden && !isOfflineModalOpen), {
    onClose: () => {
      if (!isSubmitting && !isOfflineModalOpen) onClose();
    },
  });

  useEffect(() => {
    if (isOpen && orden) {
      setResolucion(orden.resolucion || orden.diagnostico_tecnico || '');
      setHorasInvertidas(orden.horasInvertidas || 1.5);
      setMaterialesUsados(orden.materialesUsados || []);
      setNuevoMaterialTexto('');
      setCantidadMaterial(1);
      setSinMateriales(false);
      setIsSubmitting(false);
      setErrorValidacion(null);
    }
  }, [isOpen, orden]);

  if (!isOpen || !orden) return null;

  // Validación estricta de Ownership / Asignación por UUID:
  // Solo el técnico titular vigente de la orden puede operar el formulario.
  const idTecnicoOrden = String(
    orden.id_tecnico_asignado ||
    orden.id_tecnico ||
    orden.tecnico_id ||
    orden.orden_trabajo?.id_tecnico ||
    orden.ordenes_trabajo?.[0]?.id_tecnico ||
    orden.incidencia?.id_tecnico_asignado ||
    orden.incidencia?.ordenes_trabajo?.[0]?.id_tecnico ||
    ''
  ).trim().toLowerCase();

  const idUsuarioActual = String(
    tecnicoActual?.id_usuario ||
    tecnicoActual?.id ||
    tecnicoActual?.userId ||
    tecnicoActual?.sub ||
    ''
  ).trim().toLowerCase();

  const puedeResolverIncidencia = hasPermission('incidencias:resolver');
  const esTecnicoAsignado =
    puedeResolverIncidencia &&
    Boolean(idTecnicoOrden) &&
    Boolean(idUsuarioActual) &&
    idTecnicoOrden === idUsuarioActual;

  const nombreTecnicoAsignado =
    orden.nombre_tecnico ||
    orden.tecnico_nombre ||
    orden.orden_trabajo?.nombre_tecnico ||
    orden.ordenes_trabajo?.[0]?.nombre_tecnico ||
    orden.asignado ||
    idTecnicoOrden ||
    'Otro técnico';

  const idIncidenciaBackend = orden.id_incidencia || orden.incidencia_id || orden.id;
  const idOrdenBackend = orden.id_orden || orden.orden_trabajo?.id_orden || null;
  const esOrdenUuid = Boolean(idOrdenBackend && !String(idOrdenBackend).startsWith('ORD-'));

  const resolucionValida = resolucion.trim().length >= 10;
  const horasValidas = Number(horasInvertidas) > 0;
  const isFormCompletarValido = resolucionValida && horasValidas;
  const isSubmitDisabled = isSubmitting || !isFormCompletarValido;

  // Manejadores para Horas (Touch Stepper)
  const incrementarHoras = (cantidad = 0.5) => {
    setHorasInvertidas((prev) => Math.min(24, Math.round((Number(prev) + cantidad) * 10) / 10));
  };

  const decrementarHoras = (cantidad = 0.5) => {
    setHorasInvertidas((prev) => Math.max(0.5, Math.round((Number(prev) - cantidad) * 10) / 10));
  };

  const setHorasPreset = (h) => {
    setHorasInvertidas(h);
  };

  // Manejadores para Materiales
  const agregarMaterialPreset = (nombre) => {
    if (sinMateriales) setSinMateriales(false);
    const yaExiste = materialesUsados.find((m) => m.nombre === nombre);
    if (yaExiste) {
      setMaterialesUsados((prev) =>
        prev.map((m) =>
          m.nombre === nombre ? { ...m, cantidad: m.cantidad + 1 } : m
        )
      );
    } else {
      setMaterialesUsados((prev) => [...prev, { nombre, cantidad: 1 }]);
    }
  };

  const agregarMaterialCustom = (e) => {
    if (e) e.preventDefault();
    if (!nuevoMaterialTexto.trim()) return;
    if (sinMateriales) setSinMateriales(false);

    setMaterialesUsados((prev) => [
      ...prev,
      { nombre: nuevoMaterialTexto.trim(), cantidad: Math.max(1, Number(cantidadMaterial) || 1) }
    ]);
    setNuevoMaterialTexto('');
    setCantidadMaterial(1);
  };

  const eliminarMaterial = (index) => {
    setMaterialesUsados((prev) => prev.filter((_, i) => i !== index));
  };

  const toggleSinMateriales = () => {
    setSinMateriales((prev) => {
      const nuevo = !prev;
      if (nuevo) setMaterialesUsados([]);
      return nuevo;
    });
  };

  const extraerMensajeError = (error, fallbackMensaje) => {
    const raw = error?.response?.data?.message || error?.message || fallbackMensaje;
    return Array.isArray(raw) ? raw.join(', ') : String(raw);
  };

  // Helper para registrar diagnóstico en orden de trabajo
  const registrarDiagnosticoOrden = async (textoDiagnostico) => {
    if (esOrdenUuid) {
      await api.patch(`/ordenes-trabajo/${idOrdenBackend}/diagnostico`, {
        diagnostico_tecnico: textoDiagnostico,
      });
    } else {
      await api.post('/ordenes-trabajo/diagnostico', {
        id_incidencia: idIncidenciaBackend,
        id_tecnico: idTecnicoOrden || idUsuarioActual,
        diagnostico_tecnico: textoDiagnostico,
      });
    }
  };

  const ejecutarOperacionEnvio = async ({
    esValido,
    mensajeValidacion,
    fallbackErrorMensaje,
    operacion,
  }) => {
    if (!esTecnicoAsignado) {
      setErrorValidacion('Operación denegada: No eres el técnico asignado a esta tarea.');
      return;
    }

    if (isSubmitting) return;

    if (!esValido) {
      if (mensajeValidacion) setErrorValidacion(mensajeValidacion);
      return;
    }

    setErrorValidacion(null);

    const estaDesconectado = !isOnline || !isServerReachable || (typeof navigator !== 'undefined' && !navigator.onLine);
    if (estaDesconectado) {
      setIsOfflineModalOpen(true);
      return;
    }

    setIsSubmitting(true);

    try {
      await operacion();
      onClose();
    } catch (error) {
      const esFalloServidor =
        !error.response ||
        [502, 503, 504].includes(error.response?.status) ||
        error.code === 'ERR_NETWORK';

      if (esFalloServidor) {
        setIsOfflineModalOpen(true);
        return;
      }

      const mensajeError = extraerMensajeError(error, fallbackErrorMensaje);
      setErrorValidacion(mensajeError);
      showToast(mensajeError, 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGuardarCierre = async () => {
    let mensajeValidacion = null;
    if (!resolucionValida) {
      mensajeValidacion = 'La resolución debe contener al menos 10 caracteres detallando el trabajo.';
    } else if (!horasValidas) {
      mensajeValidacion = 'Debes indicar una cantidad válida de horas invertidas.';
    }

    await ejecutarOperacionEnvio({
      esValido: isFormCompletarValido,
      mensajeValidacion,
      fallbackErrorMensaje: 'Error al registrar la confirmación del mantenimiento en el servidor.',
      operacion: async () => {
        const comentarioResolucion = resolucion.trim();
        await registrarDiagnosticoOrden(comentarioResolucion);
        await api.patch(`/incidencias/${idIncidenciaBackend}/resolver`, {
          comentario: comentarioResolucion,
        });

        showToast(
          '¡Mantenimiento técnico confirmado! La incidencia pasó a Resuelta y fue notificada a supervisión.',
          'success'
        );

        if (onCierreExitoso) {
          onCierreExitoso({
            estado: 'Resuelta',
            id_estado: ESTADOS_INCIDENCIA_ID.RESUELTA,
            resolucion: comentarioResolucion,
            horasInvertidas: Number(horasInvertidas),
            materialesUsados: sinMateriales ? [] : materialesUsados,
            fechaCierre: new Date().toISOString(),
          });
        }
      },
    });
  };

  const handleConfirmarOffline = async () => {
    setIsOfflineModalOpen(false);

    try {
      const comentarioResolucion = resolucion.trim();
      await encolarAccionSincronizable({
        tipo: 'actualizar_estado',
        payload: {
          id_incidencia: idIncidenciaBackend,
          id_estado: ESTADOS_INCIDENCIA_ID.RESUELTA,
          comentario: comentarioResolucion,
          diagnostico_tecnico: comentarioResolucion,
        },
        id_registro_local: idOrdenBackend || orden.id || null,
      });

      showToast(
        'Estás trabajando sin conexión. Tu resolución quedó encolada y se enviará al servidor al recuperar la señal.',
        'info'
      );
      onClose();
    } catch (err) {
      const msg = err?.message || 'No fue posible encolar la acción para sincronización offline.';
      setErrorValidacion(msg);
      showToast(msg, 'error');
    }
  };

  const handleCancelarOffline = () => {
    setIsOfflineModalOpen(false);
    setIsSubmitting(false);
  };

  return (
    <div
      id="modal-cierre-mantenimiento-overlay"
      className="fixed inset-0 z-50 overflow-y-auto bg-gray-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 md:p-6 animate-fadeIn"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        id="modal-cierre-contenedor"
        className="bg-white w-full max-w-2xl rounded-xl shadow-2xl border border-gray-200 overflow-hidden flex flex-col max-h-[92vh] sm:max-h-[88vh] transform transition-all focus:outline-none"
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-cierre-titulo"
      >
        {/* Cabecera del Modal */}
        <div className="px-5 sm:px-6 py-4 flex items-center justify-between flex-shrink-0 text-white bg-primary">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center text-white flex-shrink-0 border border-white/20">
              <FiTool className="w-5 h-5 text-white" />
            </div>
            <div>
              <h3 id="modal-cierre-titulo" className="text-lg sm:text-xl font-bold tracking-tight">
                Confirmación de Mantenimiento Técnico
              </h3>
              <p className="text-xs text-white/80 mt-0.5 flex items-center gap-2">
                <span>Orden: <strong>{orden.id_orden || orden.orden_trabajo?.id_orden || orden.id}</strong></span>
                <span>•</span>
                <span>Activo: <strong>{orden.nombre_activo || orden.id_activo || 'N/A'}</strong></span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Cerrar"
            className="w-9 h-9 rounded-lg bg-white/10 hover:bg-white/25 text-white flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring disabled:opacity-50 cursor-pointer"
          >
            <FiX className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {!esTecnicoAsignado ? (
            <div
              id="alerta-acceso-restringido-tecnico"
              className="bg-amber-50 border-2 border-amber-300 rounded-xl p-5 text-amber-900 space-y-4 animate-fadeIn"
            >
              <div className="flex items-start gap-3.5">
                <div className="p-2.5 bg-amber-200 text-amber-800 rounded-xl flex-shrink-0 mt-0.5">
                  <FiShield className="w-6 h-6" />
                </div>
                <div className="space-y-1.5 flex-1">
                  <h4 className="font-bold text-base text-amber-950">
                    Acceso Restringido al Formulario Finalizativo
                  </h4>
                  <p className="text-sm text-amber-800 leading-relaxed">
                    Esta orden de mantenimiento está asignada a:{' '}
                    <strong className="text-amber-950 underline font-semibold">
                      {nombreTecnicoAsignado}
                    </strong>.
                  </p>
                  <p className="text-xs text-amber-700 bg-amber-100/60 p-3 rounded-lg border border-amber-200">
                    <strong>Regla de negocio:</strong> Solo el técnico asignado vigente puede reportar la resolución técnica de la incidencia.
                  </p>
                  <div className="text-xs text-gray-600 pt-1">
                    Tu perfil activo actualmente es: <strong className="text-gray-900">{tecnicoActual?.nombre || 'Técnico no identificado'}</strong>.
                  </div>
                </div>
              </div>

              <div className="flex justify-end pt-2 border-t border-amber-200">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-5 py-2.5 bg-amber-700 hover:bg-amber-800 text-white rounded-lg text-sm font-medium transition-colors shadow-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring"
                >
                  Entendido, volver
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 sm:p-4 text-xs text-slate-700 grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="flex items-center gap-2">
                  <FiBox className="w-4 h-4 text-primary flex-shrink-0" />
                  <div>
                    <span className="text-gray-600 block text-[10px] uppercase font-semibold">Título</span>
                    <strong className="text-gray-900 truncate block">{orden.incidencia_titulo || orden.titulo || 'Mantenimiento Correctivo'}</strong>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <FiUser className="w-4 h-4 text-primary flex-shrink-0" />
                  <div>
                    <span className="text-gray-600 block text-[10px] uppercase font-semibold">Técnico Responsable</span>
                    <strong className="text-primary-950 font-semibold">{tecnicoActual?.nombre || nombreTecnicoAsignado}</strong>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <FiCheckCircle className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                  <div>
                    <span className="text-gray-600 block text-[10px] uppercase font-semibold">Nuevo Estado</span>
                    <span className="px-2 py-0.5 rounded-lg text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                      Resuelta
                    </span>
                  </div>
                </div>
              </div>

              {errorValidacion && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 text-xs flex items-center gap-2 animate-fadeIn">
                  <FiAlertTriangle className="w-4 h-4 text-red-500 flex-shrink-0" />
                  <span>{errorValidacion}</span>
                </div>
              )}

              <div className="space-y-5 animate-fadeIn">
                  {/* SECCIÓN 1: RESOLUCIÓN (OBLIGATORIO) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label htmlFor="input-resolucion" className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
                        <FiFileText className="w-4 h-4 text-primary" />
                        <span>Resolución Técnica del Trabajo</span>
                        <span className="text-red-500">*</span>
                      </label>
                      <span className={`text-[11px] font-mono ${resolucion.trim().length >= 10 ? 'text-emerald-700 font-semibold' : 'text-gray-600'}`}>
                        {resolucion.trim().length} caracteres (mín. 10)
                      </span>
                    </div>
                    <p className="text-xs text-gray-500">
                      Explica detalladamente la intervención, hallazgos, reparaciones o ajustes efectuados para solucionar la falla.
                    </p>
                    <textarea
                      id="input-resolucion"
                      rows={4}
                      value={resolucion}
                      onChange={(e) => {
                        setResolucion(e.target.value);
                        if (errorValidacion) setErrorValidacion(null);
                      }}
                      disabled={isSubmitting}
                      placeholder="Ej: Se realizó el desmontaje y limpieza de los disipadores. Se reemplazó el cable de señal dañado y se realizaron pruebas de funcionamiento durante 45 minutos sin presentar fallas..."
                      className="w-full p-3.5 bg-gray-50 border border-gray-300 rounded-xl focus:ring-2 focus:ring-primary/20 focus:border-primary focus:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:border-primary focus-visible:ring outline-none text-sm text-gray-900 transition-all resize-y min-h-[110px]"
                    />
                  </div>

                  {/* SECCIÓN 2: HORAS INVERTIDAS */}
                  <div className="space-y-2 pt-1 border-t border-gray-100">
                    <div className="flex items-center justify-between">
                      <label htmlFor="input-horas-invertidas" className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
                        <FiClock className="w-4 h-4 text-primary" />
                        <span>Horas Invertidas</span>
                        <span className="text-red-500">*</span>
                      </label>
                      <span className="text-xs text-primary font-medium bg-primary-50 px-2 py-0.5 rounded-lg border border-primary-200">
                        Tiempo de mano de obra
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                      <div className="flex items-center gap-2 bg-gray-50 p-1.5 border border-gray-300 rounded-xl">
                        <button
                          type="button"
                          id="btn-decrementar-horas"
                          onClick={() => decrementarHoras(0.5)}
                          disabled={isSubmitting || horasInvertidas <= 0.5}
                          aria-label="Restar 0.5 horas"
                          className={BOTON_STEPPER_HORAS_CLASE}
                          title="Restar 0.5 horas"
                        >
                          -
                        </button>
                        <div className="flex-1 text-center">
                          <input
                            type="number"
                            id="input-horas-invertidas"
                            step="0.5"
                            min="0.5"
                            max="24"
                            inputMode="decimal"
                            value={horasInvertidas}
                            onChange={(e) => setHorasInvertidas(Math.max(0, Number(e.target.value) || 0))}
                            disabled={isSubmitting}
                            className="w-full text-center font-bold text-xl text-gray-900 bg-transparent outline-none py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring rounded-lg"
                          />
                          <span className="text-[11px] text-gray-500 block -mt-1 font-medium">horas</span>
                        </div>
                        <button
                          type="button"
                          id="btn-incrementar-horas"
                          onClick={() => incrementarHoras(0.5)}
                          disabled={isSubmitting || horasInvertidas >= 24}
                          aria-label="Sumar 0.5 horas"
                          className={BOTON_STEPPER_HORAS_CLASE}
                          title="Sumar 0.5 horas"
                        >
                          +
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-gray-600 w-full font-medium">Acceso rápido:</span>
                        {[0.5, 1, 2, 3, 4, 8].map((h) => (
                          <button
                            key={h}
                            type="button"
                            onClick={() => setHorasPreset(h)}
                            disabled={isSubmitting}
                            className={`px-3 py-2 rounded-lg text-xs font-semibold border transition-all cursor-pointer ${Number(horasInvertidas) === h
                                ? 'bg-primary text-white border-primary shadow-xs'
                                : 'bg-white hover:bg-primary-50 text-gray-700 border-gray-300'
                              } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring`}
                          >
                            {h}h
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* SECCIÓN 3: MATERIALES USADOS */}
                  <div className="space-y-3 pt-2 border-t border-gray-100">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                      <label className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
                        <FiLayers className="w-4 h-4 text-emerald-600" />
                        <span>Materiales e Insumos Usados</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer text-xs text-gray-600 select-none">
                        <input
                          type="checkbox"
                          id="check-sin-materiales"
                          checked={sinMateriales}
                          onChange={toggleSinMateriales}
                          disabled={isSubmitting}
                          className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring border-gray-300 cursor-pointer"
                        />
                        <span>Solo mano de obra (sin materiales adicionales)</span>
                      </label>
                    </div>

                    {!sinMateriales && (
                      <div className="space-y-3 bg-gray-50/80 p-3.5 rounded-xl border border-gray-200">
                        <div>
                          <span className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider block mb-2">
                            Insumos recurrentes (toca para añadir):
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {MATERIALES_FRECUENTES.map((mat) => (
                              <button
                                key={mat}
                                type="button"
                                onClick={() => agregarMaterialPreset(mat)}
                                disabled={isSubmitting}
                                className="px-2.5 py-1.5 rounded-lg text-xs bg-white border border-gray-300 text-gray-700 hover:border-emerald-500 hover:text-emerald-700 hover:bg-emerald-50 active:scale-95 transition-all shadow-2xs flex items-center gap-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring"
                              >
                                <FiPlus className="w-3 h-3 text-emerald-600" />
                                <span>{mat}</span>
                              </button>
                            ))}
                          </div>
                        </div>

                        <form onSubmit={agregarMaterialCustom} className="flex gap-2 pt-2 border-t border-gray-200">
                          <input
                            type="text"
                            id="input-material-personalizado"
                            aria-label="Nombre de otro material o insumo"
                            value={nuevoMaterialTexto}
                            onChange={(e) => setNuevoMaterialTexto(e.target.value)}
                            placeholder="Otro material (ej. Adaptador HDMI, Canaleta 2m)..."
                            disabled={isSubmitting}
                            className="flex-1 px-3 py-2 bg-white border border-gray-300 rounded-lg text-xs text-gray-900 outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring"
                          />
                          <input
                            type="number"
                            min="1"
                            max="999"
                            value={cantidadMaterial}
                            onChange={(e) => setCantidadMaterial(Math.max(1, Number(e.target.value) || 1))}
                            disabled={isSubmitting}
                            title="Cantidad"
                            aria-label="Cantidad de material"
                            className="w-16 px-2 py-2 bg-white border border-gray-300 rounded-lg text-xs text-center text-gray-900 outline-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring"
                          />
                          <button
                            type="submit"
                            disabled={isSubmitting || !nuevoMaterialTexto.trim()}
                            className="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring"
                          >
                            <FiPlus className="w-3.5 h-3.5" />
                            <span>Añadir</span>
                          </button>
                        </form>

                        {materialesUsados.length > 0 ? (
                          <div className="space-y-1.5 pt-1">
                            <span className="text-[11px] font-semibold text-gray-600 block">
                              Materiales registrados para esta orden ({materialesUsados.length}):
                            </span>
                            <div className="max-h-36 overflow-y-auto space-y-1 pr-1">
                              {materialesUsados.map((m, idx) => (
                                <div
                                  key={idx}
                                  className="flex items-center justify-between bg-white px-3 py-2 rounded-lg border border-gray-200 text-xs text-gray-800 shadow-2xs"
                                >
                                  <div className="flex items-center gap-2">
                                    <span className="font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-lg border border-emerald-200">
                                      {m.cantidad}x
                                    </span>
                                    <span>{m.nombre}</span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => eliminarMaterial(idx)}
                                    disabled={isSubmitting}
                                    className="text-gray-500 hover:text-red-700 p-1 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 cursor-pointer"
                                    title="Eliminar material"
                                    aria-label={`Eliminar material ${m.nombre}`}
                                  >
                                    <FiTrash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : (
                          <p className="text-[11px] text-gray-600 italic text-center py-1">
                            Ningún material añadido todavía. Usa los insumos rápidos o escribe uno personalizado.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </div>
            </>
          )}
        </div>

        {esTecnicoAsignado && (
          <div className="bg-gray-50 border-t border-gray-200 px-5 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-3 flex-shrink-0">
            <div className="text-xs text-gray-500 flex items-center gap-1.5 order-2 sm:order-1">
              <FiCheck className="w-4 h-4 text-emerald-600" />
              <span>Al confirmar, la incidencia pasará a <strong>Resuelta</strong></span>
            </div>

            <div className="flex items-center gap-3 w-full sm:w-auto order-1 sm:order-2">
              <button
                type="button"
                id="btn-cancelar-cierre"
                onClick={onClose}
                disabled={isSubmitting}
                className="flex-1 sm:flex-none px-4 py-2.5 rounded-lg border border-gray-300 text-gray-700 bg-white hover:bg-gray-100 font-medium text-sm transition-colors disabled:opacity-50 cursor-pointer min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring"
              >
                Cancelar
              </button>

              <button
                type="button"
                id="btn-confirmar-cierre-mantenimiento"
                aria-label="Confirmar cierre de mantenimiento"
                onClick={handleGuardarCierre}
                disabled={isSubmitDisabled}
                className={`flex-1 sm:flex-none flex items-center justify-center gap-2 px-6 py-2.5 rounded-lg font-bold text-sm text-white shadow-md hover:shadow-lg transition-all min-h-[48px] cursor-pointer ${
                  isSubmitDisabled
                    ? 'bg-gray-400 cursor-not-allowed opacity-60'
                    : 'bg-primary hover:bg-primary-hover active:scale-98 shadow-primary/20'
                } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring`}
              >
                {isSubmitting ? (
                  <>
                    <svg className="animate-spin -ml-1 mr-2 h-4 w-4 text-white" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                    </svg>
                    <span>Guardando Cierre...</span>
                  </>
                ) : (
                  <>
                    <FiCheckCircle className="w-4 h-4" />
                    <span>Guardar y Finalizar</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* TAL-183: Modal Informativo y Alerta de Sincronización Diferida para Técnicos */}
      <OfflineActionModal
        isOpen={isOfflineModalOpen}
        actionType={ACTION_TYPES.ORDEN}
        onConfirm={handleConfirmarOffline}
        onCancel={handleCancelarOffline}
        isSubmitting={isSubmitting}
      />
    </div>
  );
};

export default ModalCierreMantenimiento;
