/**
 * Módulo de persistencia, estado y catálogo PBAC del recorrido interactivo de usuario (Onboarding Tour).
 * Maneja el almacenamiento local seguro por identidad de usuario y el filtrado puro por permisos PBAC.
 */
import { PERMISOS_AUDITORIA } from '../services/auditoriaService.js';

/**
 * Obtiene la clave única en localStorage asociada a la sesión del usuario actual
 * para persistir la finalización o salto del recorrido interactivo.
 *
 * @param {Object|null} usuario - Objeto con datos de sesión del usuario
 * @returns {string} Clave de almacenamiento local
 */
export const obtenerClaveStorageTour = (usuario) => {
  const identificador =
    usuario?.id ||
    usuario?.id_usuario ||
    usuario?.sub ||
    usuario?.rut_o_id ||
    usuario?.correo ||
    usuario?.email ||
    'usuario_general';
  return `inframe_tour_completed_${identificador}`;
};

/**
 * Verifica si el usuario autenticado ya ha completado u omitido el recorrido interactivo.
 * Resguardado con try/catch ante almacenamiento restringido (modo privado / SecurityError).
 *
 * @param {Object|null} usuario - Objeto con datos de sesión del usuario
 * @returns {boolean} Verdadero si ya fue completado previamente
 */
export const haCompletadoRecorrido = (usuario) => {
  if (typeof window === 'undefined') {
    return false;
  }
  try {
    if (!window.localStorage) return false;
    const clave = obtenerClaveStorageTour(usuario);
    return window.localStorage.getItem(clave) === 'true';
  } catch {
    return false;
  }
};

/**
 * Marca en localStorage que el usuario ha finalizado u omitido el recorrido.
 * Resguardado con try/catch ante QuotaExceededError o SecurityError.
 *
 * @param {Object|null} usuario - Objeto con datos de sesión del usuario
 * @returns {boolean} Verdadero si pudo persistirse en localStorage
 */
export const registrarFinalizacionRecorrido = (usuario) => {
  if (typeof window === 'undefined') {
    return false;
  }
  try {
    if (!window.localStorage) return false;
    const clave = obtenerClaveStorageTour(usuario);
    window.localStorage.setItem(clave, 'true');
    return true;
  } catch {
    return false;
  }
};

/**
 * Construye y filtra los pasos del recorrido interactivo basándose exclusivamente
 * en permisos granulares PBAC (`tienePermiso`), sin acoplarse al nombre del rol.
 *
 * @param {(permiso: string|string[]) => boolean} tienePermiso - Evaluador PBAC (ej. `hasPermission`)
 * @param {{ nombreUsuario?: string, nombreRol?: string }} [contexto]
 * @returns {Array<Object>} Pasos habilitados para el usuario actual
 */
export const obtenerPasosTourPorPermisos = (
  tienePermiso,
  { nombreUsuario = 'Usuario', nombreRol = 'USUARIO' } = {},
) => {
  const evaluar = typeof tienePermiso === 'function' ? tienePermiso : () => false;

  const catalogo = [
    {
      identificador: 'bienvenida',
      titulo: `¡Bienvenido a InfraManager, ${nombreUsuario}!`,
      descripcion: `Esta guía interactiva te presentará las herramientas habilitadas para tu perfil (${nombreRol}). Puedes avanzar con las flechas del teclado, Tab o el cursor.`,
      claveIcono: 'compass',
      selectorObjetivo: null,
      requiereMenuLateral: false,
      debeIncluirse: () => true,
    },
    {
      identificador: 'bandeja-incidencias',
      titulo: 'Bandeja y Seguimiento de Incidencias',
      descripcion:
        'Consulta en tiempo real el listado de incidencias registradas, su prioridad actual, el técnico responsable y el avance de cada solicitud hasta su cierre.',
      claveIcono: 'info',
      selectorObjetivo: '[data-tour="nav-incidencias"]',
      requiereMenuLateral: true,
      debeIncluirse: () => evaluar('incidencias:ver'),
    },
    {
      identificador: 'reportar-incidencia',
      titulo: 'Reportar Falla o Incidencia Técnica',
      descripcion:
        'Registra nuevas fallas sobre activos institucionales validando su código QR o buscándolos en el inventario, y adjunta hasta 5 evidencias fotográficas.',
      claveIcono: 'alert',
      selectorObjetivo: '[data-tour="nav-incidencias"]',
      requiereMenuLateral: true,
      debeIncluirse: () => evaluar('incidencias:crear'),
    },
    {
      identificador: 'diagnostico-resolucion',
      titulo: 'Órdenes "Mis Asignadas" y Diagnóstico Técnico',
      descripcion:
        'Gestiona las órdenes de trabajo asignadas a tu cuenta, documenta el diagnóstico técnico en terreno y confirma la resolución de la falla.',
      claveIcono: 'tool',
      selectorObjetivo: '[data-tour="nav-incidencias"]',
      requiereMenuLateral: true,
      debeIncluirse: () => evaluar('ordenes:diagnosticar') || evaluar('incidencias:resolver'),
    },
    {
      identificador: 'triaje-asignacion',
      titulo: 'Priorización Dinámica y Asignación a Técnicos',
      descripcion:
        'Clasifica la prioridad operativa (baja, media, alta, crítica) y asigna o reasigna órdenes de trabajo a técnicos activos con trazabilidad completa.',
      claveIcono: 'users',
      selectorObjetivo: '[data-tour="nav-incidencias"]',
      requiereMenuLateral: true,
      debeIncluirse: () =>
        evaluar('incidencias:clasificar_prioridad') || evaluar('ordenes:asignar'),
    },
    {
      identificador: 'agenda-mantenimientos',
      titulo: 'Planificación y Agenda de Mantenimientos',
      descripcion:
        'Programa mantenimientos preventivos periódicos sobre equipos críticos para anticipar fallas y resguardar la continuidad operativa.',
      claveIcono: 'calendar',
      selectorObjetivo: '[data-tour="nav-mantenimientos"]',
      requiereMenuLateral: true,
      debeIncluirse: () => evaluar('mantenimientos:crear'),
    },
    {
      identificador: 'inventario-activos',
      titulo: 'Gestión Integral del Inventario TI',
      descripcion:
        'Administra el catálogo de activos institucionales: incorpora equipos con código QR único, actualiza su ubicación o estado y gestiona bajas.',
      claveIcono: 'box',
      selectorObjetivo: '[data-tour="nav-inventario"]',
      requiereMenuLateral: true,
      debeIncluirse: () => evaluar('activos:gestionar'),
    },
    {
      identificador: 'analitica-reportes',
      titulo: 'Panel Analítico de KPIs y Exportación Excel',
      descripcion:
        'Supervisa indicadores globales de resolución (MTTR), volumen de atención y descarga reportes consolidados en Excel para gestión institucional.',
      claveIcono: 'chart',
      selectorObjetivo: '[data-tour="nav-dashboard"]',
      requiereMenuLateral: true,
      debeIncluirse: () => evaluar('estadisticas:ver') || evaluar('reportes:exportar'),
    },
    {
      identificador: 'gestion-usuarios',
      titulo: 'Administración de Usuarios y Roles',
      descripcion:
        'Crea cuentas institucionales, asigna perfiles operativos y administra el estado de acceso del personal en la plataforma.',
      claveIcono: 'users',
      selectorObjetivo: '[data-tour="nav-usuarios"]',
      requiereMenuLateral: true,
      debeIncluirse: () => evaluar('usuarios:gestionar'),
    },
    {
      identificador: 'bitacora-auditoria',
      titulo: 'Bitácora de Auditoría y Salud de Servicios',
      descripcion:
        'Inspecciona las transacciones mutantes registradas en el API Gateway y verifica en vivo la disponibilidad y latencia de los microservicios.',
      claveIcono: 'shield',
      selectorObjetivo: '[data-tour="nav-auditoria"]',
      requiereMenuLateral: true,
      debeIncluirse: () => evaluar(PERMISOS_AUDITORIA),
    },
    {
      identificador: 'trazabilidad-activo',
      titulo: 'Estado e Historial de Trazabilidad de Activos',
      descripcion:
        'Consulta la línea de tiempo completa de cualquier equipo institucional (altas, mantenimientos preventivos e historial de incidencias asociadas).',
      claveIcono: 'activity',
      selectorObjetivo: '[data-tour="nav-trazabilidad"]',
      requiereMenuLateral: true,
      debeIncluirse: () => true,
    },
    {
      identificador: 'transversal-cola-offline',
      titulo: 'Soporte Offline y Sincronización Automática',
      descripcion:
        'Si pierdes señal en terreno, tus reportes y diagnósticos se encolan localmente en el dispositivo y se sincronizan al recuperar conexión.',
      claveIcono: 'refresh',
      selectorObjetivo: '[data-tour="cola-sincronizacion"]',
      requiereMenuLateral: true,
      debeIncluirse: () => true,
    },
    {
      identificador: 'transversal-perfil-sesion',
      titulo: 'Tu Perfil Institucional y Ayuda Continua',
      descripcion:
        'Revisa tu sesión activa aquí. Puedes volver a abrir esta guía en cualquier momento desde el botón de ayuda (?) en la barra superior o el menú lateral.',
      claveIcono: 'check',
      selectorObjetivo: '[data-tour="tarjeta-usuario"]',
      requiereMenuLateral: true,
      debeIncluirse: () => true,
    },
  ];

  return catalogo.filter((paso) => paso.debeIncluirse());
};
