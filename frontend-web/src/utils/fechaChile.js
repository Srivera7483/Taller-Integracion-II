/**
 * Utilidad centralizada de fechas y horas para InfraManager.
 *
 * Arquitectura temporal:
 * - PostgreSQL almacena instantes en UTC (sin desplazar horas manualmente).
 * - Backend / API Gateway transmiten instantes en ISO 8601 con zona explícita (UTC 'Z' u offset).
 * - Este módulo formatea y calcula límites de día SIEMPRE en locale 'es-CL' y zona
 *   horaria IANA 'America/Santiago' (con soporte automático de horario de verano/invierno),
 *   garantizando independencia total de la zona horaria o idioma del navegador.
 */

export const LOCALE_CHILE = 'es-CL';
export const TIMEZONE_CHILE = 'America/Santiago';

const REGEX_SOLO_FECHA = /^(\d{4})-(\d{2})-(\d{2})$/;
const REGEX_DATETIME_LOCAL =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;

const pad2 = (valor) => String(valor).padStart(2, '0');

const formateadorPartesChile = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIMEZONE_CHILE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/**
 * Extrae las partes de calendario y reloj en zona horaria 'America/Santiago'
 * para un instante dado, sin depender de la zona horaria del navegador.
 */
export function obtenerPartesFechaChile(valor = new Date()) {
  const fecha = valor instanceof Date ? valor : parsearFecha(valor);
  if (!fecha) return null;

  const partes = formateadorPartesChile.formatToParts(fecha);
  const mapa = {};
  for (const parte of partes) {
    if (parte.type !== 'literal') {
      mapa[parte.type] = Number(parte.value);
    }
  }

  return {
    year: mapa.year,
    month: mapa.month,
    day: mapa.day,
    hour: mapa.hour === 24 ? 0 : mapa.hour,
    minute: mapa.minute,
    second: mapa.second,
  };
}

/**
 * Calcula el desplazamiento real (en ms) de 'America/Santiago' respecto a UTC
 * en un instante concreto, respetando automáticamente los cambios DST (UTC-3 / UTC-4).
 */
function obtenerOffsetMsChile(fechaUtc) {
  const partes = obtenerPartesFechaChile(fechaUtc);
  if (!partes) return 0;

  const instanteComoUtc = Date.UTC(
    partes.year,
    partes.month - 1,
    partes.day,
    partes.hour,
    partes.minute,
    partes.second,
    fechaUtc.getUTCMilliseconds(),
  );
  return instanteComoUtc - fechaUtc.getTime();
}

/**
 * Construye un instante UTC (Date) exacto a partir de una fecha y hora de reloj
 * expresadas en 'America/Santiago' (resolución en 2 pasadas para bordes DST).
 */
export function crearInstanteDesdeHorarioChile(
  year,
  month,
  day,
  hour = 0,
  minute = 0,
  second = 0,
  millisecond = 0,
) {
  const muroUtcMs = Date.UTC(year, month - 1, day, hour, minute, second, millisecond);
  const offsetInicial = obtenerOffsetMsChile(new Date(muroUtcMs));
  const candidato = muroUtcMs - offsetInicial;
  const offsetRefinado = obtenerOffsetMsChile(new Date(candidato));
  return new Date(muroUtcMs - offsetRefinado);
}

/**
 * Parsea de forma segura un valor temporal (Date, timestamp numérico, ISO 8601
 * o cadena YYYY-MM-DD).
 *
 * - Para ISO 8601 con zona explícita ('Z' o ±HH:MM), conserva el instante exacto.
 * - Para cadenas 'YYYY-MM-DD' puras (solo fecha calendario), se posiciona al mediodía
 *   de 'America/Santiago' para evitar desplazamientos al día anterior.
 * - Para cadenas 'YYYY-MM-DDTHH:mm' sin zona (como <input type="datetime-local">),
 *   se interpreta en 'America/Santiago', nunca en la zona horaria del dispositivo.
 */
export function parsearFecha(valor) {
  if (valor === null || valor === undefined || valor === '') return null;

  if (valor instanceof Date) {
    return Number.isNaN(valor.getTime()) ? null : valor;
  }

  if (typeof valor === 'number') {
    const fechaNum = new Date(valor);
    return Number.isNaN(fechaNum.getTime()) ? null : fechaNum;
  }

  if (typeof valor === 'string') {
    const limpio = valor.trim();
    if (!limpio) return null;

    const matchFecha = REGEX_SOLO_FECHA.exec(limpio);
    if (matchFecha) {
      const anio = Number(matchFecha[1]);
      const mes = Number(matchFecha[2]);
      const dia = Number(matchFecha[3]);
      return crearInstanteDesdeHorarioChile(anio, mes, dia, 12, 0, 0, 0);
    }

    const matchLocal = REGEX_DATETIME_LOCAL.exec(limpio);
    if (matchLocal) {
      const anio = Number(matchLocal[1]);
      const mes = Number(matchLocal[2]);
      const dia = Number(matchLocal[3]);
      const hora = Number(matchLocal[4]);
      const min = Number(matchLocal[5]);
      const seg = matchLocal[6] ? Number(matchLocal[6]) : 0;
      const ms = matchLocal[7] ? Number(matchLocal[7].padEnd(3, '0')) : 0;
      return crearInstanteDesdeHorarioChile(anio, mes, dia, hora, min, seg, ms);
    }

    const fechaIso = new Date(limpio);
    return Number.isNaN(fechaIso.getTime()) ? null : fechaIso;
  }

  return null;
}

/**
 * Formatea una fecha usando estrictamente es-CL y America/Santiago.
 * Ejemplo por defecto: "29-11-2026".
 */
export function formatearFechaChile(valor, opciones = {}, fallback = '') {
  const fecha = parsearFecha(valor);
  if (!fecha) return fallback;

  try {
    return new Intl.DateTimeFormat(LOCALE_CHILE, {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      ...opciones,
      timeZone: TIMEZONE_CHILE,
    }).format(fecha);
  } catch {
    return fallback;
  }
}

/**
 * Formatea una hora usando estrictamente es-CL y America/Santiago (formato 24h).
 * Ejemplo por defecto: "18:30:00".
 */
export function formatearHoraChile(valor, opciones = {}, fallback = '') {
  const fecha = parsearFecha(valor);
  if (!fecha) return fallback;

  try {
    return new Intl.DateTimeFormat(LOCALE_CHILE, {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      ...opciones,
      timeZone: TIMEZONE_CHILE,
    }).format(fecha);
  } catch {
    return fallback;
  }
}

/**
 * Formatea fecha y hora usando estrictamente es-CL y America/Santiago.
 * Ejemplo por defecto: "29-11-2026, 18:30".
 */
export function formatearFechaHoraChile(valor, opciones = {}, fallback = '') {
  const fecha = parsearFecha(valor);
  if (!fecha) return fallback;

  try {
    return new Intl.DateTimeFormat(LOCALE_CHILE, {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      ...opciones,
      timeZone: TIMEZONE_CHILE,
    }).format(fecha);
  } catch {
    return fallback;
  }
}

/**
 * Devuelve la clave de día calendario 'YYYY-MM-DD' en America/Santiago.
 */
export function obtenerClaveDiaChile(valor = new Date()) {
  const partes = obtenerPartesFechaChile(valor);
  if (!partes) return '';
  return `${partes.year}-${pad2(partes.month)}-${pad2(partes.day)}`;
}

/**
 * Calcula los instantes UTC exactos correspondientes al inicio (00:00:00.000)
 * y término (23:59:59.999) del día en America/Santiago.
 */
export function obtenerRangoDiaChile(valor = new Date()) {
  const partes = obtenerPartesFechaChile(valor);
  if (!partes) return null;

  return {
    inicio: crearInstanteDesdeHorarioChile(partes.year, partes.month, partes.day, 0, 0, 0, 0),
    fin: crearInstanteDesdeHorarioChile(partes.year, partes.month, partes.day, 23, 59, 59, 999),
  };
}

/**
 * Determina si dos instantes pertenecen al mismo día calendario en America/Santiago.
 */
export function esMismoDiaChile(fechaA, fechaB) {
  const claveA = obtenerClaveDiaChile(fechaA);
  const claveB = obtenerClaveDiaChile(fechaB);
  return Boolean(claveA && claveB && claveA === claveB);
}

/**
 * Formatea un instante al valor esperado por <input type="datetime-local">
 * ('YYYY-MM-DDTHH:mm') expresado en America/Santiago.
 */
export function formatearParaDatetimeLocalChile(valor = new Date()) {
  const partes = obtenerPartesFechaChile(valor);
  if (!partes) return '';
  return `${partes.year}-${pad2(partes.month)}-${pad2(partes.day)}T${pad2(partes.hour)}:${pad2(partes.minute)}`;
}

/**
 * Interpreta una cadena proveniente de <input type="datetime-local">
 * ('YYYY-MM-DDTHH:mm') en America/Santiago y retorna un objeto Date (instante UTC).
 */
export function parsearDatetimeLocalChile(valorDatetimeLocal) {
  return parsearFecha(valorDatetimeLocal);
}

/**
 * Convierte una cadena de <input type="datetime-local"> interpretada en
 * America/Santiago a ISO 8601 en UTC ('...Z') listo para enviar al backend.
 */
export function convertirDatetimeLocalChileAIso(valorDatetimeLocal) {
  const fecha = parsearDatetimeLocalChile(valorDatetimeLocal);
  return fecha ? fecha.toISOString() : '';
}

/**
 * Desplaza una fecha calendario (year, month, day) una cantidad entera de días
 * y la devuelve como 'YYYY-MM-DD' sin depender de la zona horaria del navegador.
 */
function formatearCalendarioUtcYmd(fechaUtc) {
  const anio = fechaUtc.getUTCFullYear();
  const mes = pad2(fechaUtc.getUTCMonth() + 1);
  const dia = pad2(fechaUtc.getUTCDate());
  return `${anio}-${mes}-${dia}`;
}

/**
 * Calcula los rangos rápidos (hoy, esta semana, este mes, próximos 30 días)
 * tomando como referencia estricta el calendario actual de America/Santiago.
 */
export function obtenerRangosRapidosChile(ahora = new Date()) {
  const partes = obtenerPartesFechaChile(ahora);
  if (!partes) {
    return {
      hoy: { inicio: '', fin: '' },
      semana: { inicio: '', fin: '' },
      mes: { inicio: '', fin: '' },
      proximos30: { inicio: '', fin: '' },
    };
  }

  const baseUtc = new Date(Date.UTC(partes.year, partes.month - 1, partes.day));
  const hoyYmd = formatearCalendarioUtcYmd(baseUtc);

  const diaSemana = baseUtc.getUTCDay(); // 0 = domingo, 1 = lunes...
  const diffLunes = diaSemana === 0 ? -6 : 1 - diaSemana;
  const lunesUtc = new Date(Date.UTC(partes.year, partes.month - 1, partes.day + diffLunes));
  const domingoUtc = new Date(Date.UTC(partes.year, partes.month - 1, partes.day + diffLunes + 6));

  const primerDiaMesUtc = new Date(Date.UTC(partes.year, partes.month - 1, 1));
  const ultimoDiaMesUtc = new Date(Date.UTC(partes.year, partes.month, 0));

  const mas30Utc = new Date(Date.UTC(partes.year, partes.month - 1, partes.day + 30));

  return {
    hoy: { inicio: hoyYmd, fin: hoyYmd },
    semana: {
      inicio: formatearCalendarioUtcYmd(lunesUtc),
      fin: formatearCalendarioUtcYmd(domingoUtc),
    },
    mes: {
      inicio: formatearCalendarioUtcYmd(primerDiaMesUtc),
      fin: formatearCalendarioUtcYmd(ultimoDiaMesUtc),
    },
    proximos30: {
      inicio: hoyYmd,
      fin: formatearCalendarioUtcYmd(mas30Utc),
    },
  };
}

/**
 * Retorna el año calendario actual en America/Santiago.
 */
export function obtenerAnioActualChile(ahora = new Date()) {
  const partes = obtenerPartesFechaChile(ahora);
  return partes ? partes.year : new Date().getUTCFullYear();
}
