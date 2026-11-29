import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  FiChevronLeft,
  FiChevronRight,
  FiX,
  FiCheck,
  FiInfo,
  FiAlertCircle,
  FiTool,
  FiCalendar,
  FiActivity,
  FiBox,
  FiUsers,
  FiBarChart2,
  FiRefreshCw,
  FiCompass,
  FiShield,
} from 'react-icons/fi';
import { getUsuarioActual, hasPermission } from '../services/authService';
import {
  obtenerPasosTourPorPermisos,
  registrarFinalizacionRecorrido,
} from '../utils/userTourStorage';
import { useFocusTrap } from '../hooks/useFocusTrap';

const ICONOS_POR_CLAVE = {
  compass: FiCompass,
  info: FiInfo,
  alert: FiAlertCircle,
  tool: FiTool,
  users: FiUsers,
  calendar: FiCalendar,
  box: FiBox,
  chart: FiBarChart2,
  shield: FiShield,
  activity: FiActivity,
  refresh: FiRefreshCw,
  check: FiCheck,
};

/**
 * Componente de Guía Visual Interactiva de Usuario (Onboarding Tour).
 *
 * Diseñado conforme a la especificación PBAC pura (`hasPermission`), el Diagrama de Casos de Uso
 * institucional, WCAG 2.1 AA (`useFocusTrap`) y los lineamientos de `TAL-206` / `TAL-222`.
 */
export const UserTourGuide = ({
  estaAbierto,
  alCerrar,
  alCambiarEstadoMenuMovil,
}) => {
  const [indicePasoActual, setIndicePasoActual] = useState(0);
  const [rectanguloObjetivo, setRectanguloObjetivo] = useState(null);

  const usuario = getUsuarioActual();
  const nombreRol = String(
    usuario?.rol?.nombre_rol || usuario?.rol || 'USUARIO',
  )
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

  const nombreUsuario =
    `${usuario?.nombre || ''} ${usuario?.apellido || ''}`.trim() ||
    usuario?.correo ||
    usuario?.email ||
    'Usuario';

  const pasosFiltrados = useMemo(
    () =>
      obtenerPasosTourPorPermisos(hasPermission, {
        nombreUsuario,
        nombreRol,
      }),
    [nombreRol, nombreUsuario],
  );

  const pasoActual = pasosFiltrados[indicePasoActual] || pasosFiltrados[0];

  // Mide únicamente coordenadas del elemento objetivo (sin llamar scrollIntoView dentro del listener scroll)
  const medirCoordenadasObjetivo = useCallback(() => {
    if (!pasoActual?.selectorObjetivo || typeof document === 'undefined') {
      setRectanguloObjetivo(null);
      return;
    }

    const elemento = document.querySelector(pasoActual.selectorObjetivo);
    if (!elemento) {
      setRectanguloObjetivo(null);
      return;
    }

    const rectangulo = elemento.getBoundingClientRect();
    setRectanguloObjetivo({
      top: rectangulo.top,
      left: rectangulo.left,
      width: rectangulo.width,
      height: rectangulo.height,
      bottom: rectangulo.bottom,
      right: rectangulo.right,
    });
  }, [pasoActual]);

  // Sincronizar apertura del Sidebar móvil y medir coordenadas en cambio de paso, scroll y resize
  useEffect(() => {
    if (!estaAbierto || typeof window === 'undefined') return undefined;

    const sincronizarMenuYMedir = () => {
      const esPantallaMovil = window.innerWidth < 1024;
      const debeAbrirMenu = Boolean(esPantallaMovil && pasoActual?.requiereMenuLateral);
      if (typeof alCambiarEstadoMenuMovil === 'function') {
        alCambiarEstadoMenuMovil(debeAbrirMenu);
      }
      medirCoordenadasObjetivo();
    };

    sincronizarMenuYMedir();

    // Desplazar suavemente hacia el objetivo UNA sola vez al cambiar de paso
    if (pasoActual?.selectorObjetivo) {
      const elemento = document.querySelector(pasoActual.selectorObjetivo);
      if (elemento && typeof elemento.scrollIntoView === 'function') {
        elemento.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }

    const retrasos = [50, 160, 320];
    const temporizadores = retrasos.map((ms) =>
      setTimeout(medirCoordenadasObjetivo, ms),
    );

    window.addEventListener('resize', sincronizarMenuYMedir);
    window.addEventListener('scroll', medirCoordenadasObjetivo, true);

    return () => {
      temporizadores.forEach((temporizadorId) => clearTimeout(temporizadorId));
      window.removeEventListener('resize', sincronizarMenuYMedir);
      window.removeEventListener('scroll', medirCoordenadasObjetivo, true);
    };
  }, [estaAbierto, pasoActual, alCambiarEstadoMenuMovil, medirCoordenadasObjetivo]);

  const cerrarYPersistir = useCallback(() => {
    if (typeof alCambiarEstadoMenuMovil === 'function') {
      alCambiarEstadoMenuMovil(false);
    }
    registrarFinalizacionRecorrido(usuario);
    alCerrar();
  }, [alCambiarEstadoMenuMovil, alCerrar, usuario]);

  const handleBackdropClick = useCallback(() => {
    if (typeof alCambiarEstadoMenuMovil === 'function') {
      alCambiarEstadoMenuMovil(false);
    }
    // Si el usuario ya avanzó más allá de la bienvenida, se registra como visto;
    // en el paso 1 evita marcarlo completado por un roce accidental fuera de la tarjeta.
    if (indicePasoActual > 0) {
      registrarFinalizacionRecorrido(usuario);
    }
    alCerrar();
  }, [alCambiarEstadoMenuMovil, alCerrar, indicePasoActual, usuario]);

  const handleSiguiente = useCallback(() => {
    if (indicePasoActual < pasosFiltrados.length - 1) {
      setIndicePasoActual((previo) => previo + 1);
    } else {
      cerrarYPersistir();
    }
  }, [cerrarYPersistir, indicePasoActual, pasosFiltrados.length]);

  const handleAnterior = useCallback(() => {
    if (indicePasoActual > 0) {
      setIndicePasoActual((previo) => previo - 1);
    }
  }, [indicePasoActual]);

  // Trampa de foco y cierre con Escape conforme a WCAG 2.1 AA (W3C APG Dialog)
  const dialogRef = useFocusTrap(Boolean(estaAbierto && pasosFiltrados.length > 0), {
    onClose: cerrarYPersistir,
    closeOnEscape: true,
  });

  // Navegación adicional con flechas izquierda/derecha SIN secuestrar Enter sobre botones enfocados
  useEffect(() => {
    if (!estaAbierto) return undefined;

    const manejarFlechas = (evento) => {
      if (evento.key === 'ArrowRight') {
        evento.preventDefault();
        handleSiguiente();
      } else if (evento.key === 'ArrowLeft') {
        evento.preventDefault();
        handleAnterior();
      }
    };

    window.addEventListener('keydown', manejarFlechas);
    return () => window.removeEventListener('keydown', manejarFlechas);
  }, [estaAbierto, handleSiguiente, handleAnterior]);

  const estiloPopover = useMemo(() => {
    if (!rectanguloObjetivo || typeof window === 'undefined') {
      return {
        top: '50%',
        left: '50%',
        transform: 'translate(-50%, -50%)',
        position: 'fixed',
      };
    }

    const anchoVentana = window.innerWidth;
    const altoVentana = window.innerHeight;
    const esDispositivoMovil = anchoVentana < 768;

    if (esDispositivoMovil) {
      const objetivoEnMitadSuperior = rectanguloObjetivo.bottom < altoVentana * 0.55;
      if (objetivoEnMitadSuperior) {
        return {
          bottom: 16,
          left: 12,
          right: 12,
          position: 'fixed',
          maxWidth: 'calc(100% - 24px)',
        };
      }
      return {
        top: 16,
        left: 12,
        right: 12,
        position: 'fixed',
        maxWidth: 'calc(100% - 24px)',
      };
    }

    const anchoEstimadoPopover = Math.min(420, anchoVentana - 32);
    const altoEstimadoPopover = 360;

    if (rectanguloObjetivo.right + anchoEstimadoPopover + 24 <= anchoVentana) {
      return {
        top: Math.max(16, Math.min(rectanguloObjetivo.top, altoVentana - altoEstimadoPopover)),
        left: rectanguloObjetivo.right + 16,
        position: 'fixed',
      };
    }

    if (rectanguloObjetivo.bottom + 300 <= altoVentana) {
      return {
        top: rectanguloObjetivo.bottom + 12,
        left: Math.max(16, Math.min(rectanguloObjetivo.left, anchoVentana - anchoEstimadoPopover - 16)),
        position: 'fixed',
      };
    }

    return {
      top: '50%',
      left: '50%',
      transform: 'translate(-50%, -50%)',
      position: 'fixed',
    };
  }, [rectanguloObjetivo]);

  if (!estaAbierto || pasosFiltrados.length === 0) {
    return null;
  }

  const esUltimoPaso = indicePasoActual === pasosFiltrados.length - 1;
  const IconoPaso = ICONOS_POR_CLAVE[pasoActual?.claveIcono] || FiInfo;

  return createPortal(
    <div
      ref={dialogRef}
      id="contenedor-tour-guiado"
      role="dialog"
      aria-modal="true"
      aria-labelledby="titulo-tour-guia"
      aria-describedby="descripcion-tour-guia"
      tabIndex={-1}
      className="fixed inset-0 z-[100] select-none focus:outline-none"
    >
      {rectanguloObjetivo ? (
        <>
          <div
            className="fixed inset-0 cursor-pointer z-[100]"
            onClick={handleBackdropClick}
            aria-hidden="true"
          />
          <div
            data-testid="spotlight-tour"
            aria-hidden="true"
            className="fixed pointer-events-none rounded-xl ring-4 ring-primary ring-offset-2 ring-offset-black/10 transition-all duration-300 ease-out z-[101]"
            style={{
              top: rectanguloObjetivo.top - 4,
              left: rectanguloObjetivo.left - 4,
              width: rectanguloObjetivo.width + 8,
              height: rectanguloObjetivo.height + 8,
              boxShadow: '0 0 0 9999px rgba(3, 7, 18, 0.70)',
            }}
          />
        </>
      ) : (
        <div
          className="fixed inset-0 bg-gray-950/70 transition-opacity duration-300 z-[100]"
          onClick={handleBackdropClick}
          aria-hidden="true"
        />
      )}

      <div
        style={estiloPopover}
        className="w-full max-w-sm sm:max-w-md max-h-[calc(100vh-2rem)] overflow-y-auto bg-white rounded-2xl shadow-2xl border border-gray-100 p-5 sm:p-6 z-[102] transition-all duration-300 animate-fade-in pointer-events-auto"
      >
        {/* Cabecera del paso */}
        <div className="flex items-start justify-between gap-3 mb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-primary-50 text-primary flex items-center justify-center font-bold flex-shrink-0 shadow-xs ring-1 ring-primary/20">
              <IconoPaso className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <span className="text-[11px] font-black uppercase tracking-wider text-primary">
                Paso {indicePasoActual + 1} de {pasosFiltrados.length}
              </span>
              <h2
                id="titulo-tour-guia"
                className="text-base sm:text-lg font-bold text-gray-900 leading-snug"
              >
                {pasoActual?.titulo}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={cerrarYPersistir}
            className="text-gray-500 hover:text-gray-800 p-1.5 rounded-lg hover:bg-gray-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary cursor-pointer"
            title="Saltar recorrido"
            aria-label="Cerrar y omitir recorrido interactivo"
          >
            <FiX className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Descripción del caso de uso */}
        <p
          id="descripcion-tour-guia"
          className="text-xs sm:text-sm text-gray-600 leading-relaxed mb-5"
        >
          {pasoActual?.descripcion}
        </p>

        {/* Indicador de barra de progreso */}
        <div className="w-full bg-gray-100 h-1.5 rounded-full mb-4 overflow-hidden" aria-hidden="true">
          <div
            className="bg-primary h-full transition-all duration-300 ease-out"
            style={{
              width: `${((indicePasoActual + 1) / pasosFiltrados.length) * 100}%`,
            }}
          />
        </div>

        {/* Barra de controles de navegación */}
        <div className="flex items-center justify-between gap-2 pt-2 border-t border-gray-100">
          <button
            type="button"
            onClick={cerrarYPersistir}
            className="text-xs font-semibold text-gray-600 hover:text-gray-900 px-2 py-1.5 rounded-lg hover:bg-gray-100 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            Saltar recorrido
          </button>

          <div className="flex items-center gap-2">
            {indicePasoActual > 0 && (
              <button
                type="button"
                onClick={handleAnterior}
                className="flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-gray-700 bg-gray-100 hover:bg-gray-200 active:bg-gray-300 rounded-xl transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                aria-label="Paso anterior"
              >
                <FiChevronLeft className="w-4 h-4" aria-hidden="true" />
                <span>Anterior</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleSiguiente}
              className="btn-hover-primary flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold text-white bg-primary hover:bg-primary-hover active:bg-primary-active rounded-xl shadow-sm shadow-primary/25 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1"
              aria-label={esUltimoPaso ? 'Finalizar recorrido' : 'Siguiente paso'}
            >
              <span>{esUltimoPaso ? 'Finalizar' : 'Siguiente'}</span>
              {esUltimoPaso ? (
                <FiCheck className="w-4 h-4" aria-hidden="true" />
              ) : (
                <FiChevronRight className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default UserTourGuide;
