export const MINIMO_CARACTERES_AUTOCOMPLETADO = 2;
export const MAXIMO_SUGERENCIAS_POR_GRUPO = 4;

export const normalizarTextoBusqueda = (valor) =>
  String(valor ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

const calcularPrioridadCoincidencia = (camposNormalizados, consultaNormalizada) => {
  let mejorPrioridad = 0;

  for (const campo of camposNormalizados) {
    if (!campo) continue;
    if (campo.startsWith(consultaNormalizada)) {
      return 2;
    }
    if (campo.includes(consultaNormalizada)) {
      mejorPrioridad = 1;
    }
  }

  return mejorPrioridad;
};

/**
 * Genera sugerencias acotadas para el buscador de Incidencias a partir de los datos
 * ya cargados en memoria (sin llamadas HTTP extra ni ruptura de contrato OpenAPI).
 * Excluye explícitamente `id_incidencia` y exige un mínimo de caracteres antes de desplegar.
 */
export const construirSugerenciasIncidencias = ({
  terminoBusqueda = '',
  incidencias = [],
  mapaActivos = {},
  minimoCaracteres = MINIMO_CARACTERES_AUTOCOMPLETADO,
  maximoPorGrupo = MAXIMO_SUGERENCIAS_POR_GRUPO,
} = {}) => {
  const consultaNormalizada = normalizarTextoBusqueda(terminoBusqueda);
  if (consultaNormalizada.length < minimoCaracteres) {
    return { sugerenciasActivos: [], sugerenciasTitulos: [], listaPlana: [] };
  }

  const activosUnicos = new Map();

  const registrarActivo = (idActivoCrudo, codigoQrCrudo, nombreActivoCrudo) => {
    const idActivo = String(idActivoCrudo || '').trim();
    const codigoQr = String(codigoQrCrudo || '').trim();
    const nombreActivo = String(nombreActivoCrudo || '').trim();

    if (!idActivo && !codigoQr && !nombreActivo) return;

    const claveUnica = (idActivo || codigoQr || nombreActivo).toLowerCase();
    const existente = activosUnicos.get(claveUnica);
    if (!existente) {
      activosUnicos.set(claveUnica, { idActivo, codigoQr, nombreActivo });
      return;
    }

    activosUnicos.set(claveUnica, {
      idActivo: existente.idActivo || idActivo,
      codigoQr: existente.codigoQr || codigoQr,
      nombreActivo: existente.nombreActivo || nombreActivo,
    });
  };

  for (const activo of Object.values(mapaActivos || {})) {
    if (!activo || typeof activo !== 'object') continue;
    registrarActivo(
      activo.id || activo.id_activo,
      activo.codigoQr || activo.codigo_qr,
      activo.nombre,
    );
  }

  for (const incidencia of Array.isArray(incidencias) ? incidencias : []) {
    if (!incidencia || typeof incidencia !== 'object') continue;
    const activoCatalogo = incidencia.id_activo ? mapaActivos?.[incidencia.id_activo] : null;
    registrarActivo(
      incidencia.id_activo,
      incidencia.codigo_qr_activo || activoCatalogo?.codigoQr || activoCatalogo?.codigo_qr,
      incidencia.nombre_activo || activoCatalogo?.nombre,
    );
  }

  const candidatosActivos = [];
  for (const [claveUnica, activo] of activosUnicos.entries()) {
    const camposNormalizados = [
      normalizarTextoBusqueda(activo.codigoQr),
      normalizarTextoBusqueda(activo.nombreActivo),
      normalizarTextoBusqueda(activo.idActivo),
    ];

    const prioridad = calcularPrioridadCoincidencia(camposNormalizados, consultaNormalizada);
    if (prioridad === 0) continue;

    const valorBusqueda = activo.codigoQr || activo.idActivo || activo.nombreActivo;
    const partesSecundarias = [];
    if (activo.codigoQr) partesSecundarias.push(activo.codigoQr);
    if (activo.idActivo) {
      const idCorto =
        activo.idActivo.length > 13 ? `${activo.idActivo.substring(0, 8)}...` : activo.idActivo;
      if (idCorto.toLowerCase() !== activo.codigoQr.toLowerCase()) {
        partesSecundarias.push(idCorto);
      }
    }

    candidatosActivos.push({
      prioridad,
      clave: `activo:${claveUnica}`,
      tipo: 'activo',
      etiquetaPrincipal: activo.nombreActivo || activo.codigoQr || activo.idActivo,
      etiquetaSecundaria: partesSecundarias.join(' · ') || 'Activo registrado',
      valorBusqueda,
    });
  }

  candidatosActivos.sort((primero, segundo) => {
    if (segundo.prioridad !== primero.prioridad) {
      return segundo.prioridad - primero.prioridad;
    }
    return primero.etiquetaPrincipal.localeCompare(segundo.etiquetaPrincipal, 'es');
  });

  const sugerenciasActivos = candidatosActivos
    .slice(0, maximoPorGrupo)
    .map(({ prioridad: _prioridad, ...item }) => item);

  const titulosVistos = new Set();
  const candidatosTitulos = [];

  for (const incidencia of Array.isArray(incidencias) ? incidencias : []) {
    const tituloLimpio = String(incidencia?.titulo || '').trim();
    if (!tituloLimpio) continue;

    const tituloNormalizado = normalizarTextoBusqueda(tituloLimpio);
    if (!tituloNormalizado || titulosVistos.has(tituloNormalizado)) continue;

    const prioridad = calcularPrioridadCoincidencia([tituloNormalizado], consultaNormalizada);
    if (prioridad === 0) continue;

    titulosVistos.add(tituloNormalizado);
    candidatosTitulos.push({
      prioridad,
      clave: `titulo:${tituloNormalizado}`,
      tipo: 'titulo',
      etiquetaPrincipal: tituloLimpio,
      etiquetaSecundaria: 'Título de incidencia',
      valorBusqueda: tituloLimpio,
    });
  }

  candidatosTitulos.sort((primero, segundo) => {
    if (segundo.prioridad !== primero.prioridad) {
      return segundo.prioridad - primero.prioridad;
    }
    return primero.etiquetaPrincipal.localeCompare(segundo.etiquetaPrincipal, 'es');
  });

  const sugerenciasTitulos = candidatosTitulos
    .slice(0, maximoPorGrupo)
    .map(({ prioridad: _prioridad, ...item }) => item);

  return {
    sugerenciasActivos,
    sugerenciasTitulos,
    listaPlana: [...sugerenciasActivos, ...sugerenciasTitulos],
  };
};
