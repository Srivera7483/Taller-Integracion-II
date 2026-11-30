import React, { useState, useEffect, useContext } from 'react';
import {
  FiX,
  FiCheckCircle,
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

/**
 * Modal de Confirmación y Cierre de Mantenimiento Técnico.
 * Permite al técnico asignado registrar el diagnóstico/resolución técnica final,
 * avanzando la incidencia al estado "Resuelta" conforme al MER de ORDENES_TRABAJO.
 */
const ModalCierreMantenimiento = ({
  isOpen,
  onClose,
  orden,
  tecnicoActual,
  onCierreExitoso
}) => {
  const { showToast } = useToast();

  const [resolucion, setResolucion] = useState('');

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
  const isFormCompletarValido = resolucionValida;
  const isSubmitDisabled = isSubmitting || !isFormCompletarValido;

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
    const mensajeValidacion = !resolucionValida
      ? 'La resolución debe contener al menos 10 caracteres detallando el trabajo.'
      : null;

    await ejecutarOperacionEnvio({
      esValido: isFormCompletarValido,
      mensajeValidacion,
      fallbackErrorMensaje: 'Error al registrar la confirmación del mantenimiento en el servidor.',
      operacion: async () => {
        const comentarioResolucion = resolucion.trim();
        await registrarDiagnosticoOrden(comentarioResolucion);
        const respResolver = await api.patch(`/incidencias/${idIncidenciaBackend}/resolver`, {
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
            fechaCierre:
              respResolver?.data?.fecha_cierre ||
              respResolver?.data?.fecha_creacion ||
              null,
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
                        {resolucion.trim().length} / 500 caracteres (mín. 10)
                      </span>
                    </div>
                    <p className="text-xs text-gray-600">
                      Detalla en este campo la intervención realizada, los repuestos o materiales utilizados y las pruebas efectuadas (se guarda íntegramente en el diagnóstico de la orden y en el historial de estados).
                    </p>
                    <textarea
                      id="input-resolucion"
                      rows={4}
                      maxLength={500}
                      value={resolucion}
                      onChange={(e) => {
                        setResolucion(e.target.value);
                        if (errorValidacion) setErrorValidacion(null);
                      }}
                      disabled={isSubmitting}
                      placeholder="Ej: Se realizó el desmontaje y limpieza de los disipadores. Se reemplazó 1 cable HDMI 2m y 1 fusible 5A; se realizaron pruebas de funcionamiento durante 45 minutos sin presentar fallas..."
                      className="w-full p-3.5 bg-gray-50 border border-gray-300 rounded-xl focus:ring-2 focus:ring-primary/20 focus:border-primary focus:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:border-primary focus-visible:ring outline-none text-sm text-gray-900 transition-all resize-y min-h-[110px]"
                    />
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
