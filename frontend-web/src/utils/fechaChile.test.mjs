import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LOCALE_CHILE,
  TIMEZONE_CHILE,
  convertirDatetimeLocalChileAIso,
  crearInstanteDesdeHorarioChile,
  esMismoDiaChile,
  formatearFechaChile,
  formatearFechaHoraChile,
  formatearHoraChile,
  formatearParaDatetimeLocalChile,
  obtenerClaveDiaChile,
  obtenerRangoDiaChile,
  obtenerRangosRapidosChile,
  parsearDatetimeLocalChile,
  parsearFecha,
} from './fechaChile.js';
import { formatearFechaHoraAuditoria } from '../services/auditoriaService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SRC_DIR = path.resolve(__dirname, '..');

test('fechaChile: constantes oficiales usan es-CL y America/Santiago', () => {
  assert.equal(LOCALE_CHILE, 'es-CL');
  assert.equal(TIMEZONE_CHILE, 'America/Santiago');
});

test('fechaChile: horario de verano (UTC-3) formatea e interpreta instantes sin depender de la zona del navegador', () => {
  // 2026-11-30T01:15:00.000Z corresponde a 29-11-2026 22:15:00 en America/Santiago (UTC-3)
  const isoVerano = '2026-11-30T01:15:00.000Z';

  assert.equal(obtenerClaveDiaChile(isoVerano), '2026-11-29');
  assert.equal(formatearFechaChile(isoVerano), '29-11-2026');
  assert.equal(formatearHoraChile(isoVerano), '22:15:00');
  assert.match(formatearFechaHoraChile(isoVerano), /29-11-2026.*22:15/);
  assert.equal(formatearParaDatetimeLocalChile(isoVerano), '2026-11-29T22:15');
  assert.equal(convertirDatetimeLocalChileAIso('2026-11-29T22:15'), '2026-11-30T01:15:00.000Z');
});

test('fechaChile: horario de invierno (UTC-4) aplica automáticamente el offset sin restas manuales', () => {
  // 2026-06-15T13:30:00.000Z corresponde a 15-06-2026 09:30:00 en America/Santiago (UTC-4)
  const isoInvierno = '2026-06-15T13:30:00.000Z';

  assert.equal(obtenerClaveDiaChile(isoInvierno), '2026-06-15');
  assert.equal(formatearFechaChile(isoInvierno), '15-06-2026');
  assert.equal(formatearHoraChile(isoInvierno), '09:30:00');
  assert.equal(formatearParaDatetimeLocalChile(isoInvierno), '2026-06-15T09:30');
  assert.equal(convertirDatetimeLocalChileAIso('2026-06-15T09:30'), '2026-06-15T13:30:00.000Z');
});

test('fechaChile: obtenerRangoDiaChile y esMismoDiaChile respetan medianoche de America/Santiago', () => {
  // 2026-11-30T02:59:59.999Z sigue siendo 29-11-2026 23:59:59.999 en Chile (UTC-3)
  const finDia29 = '2026-11-30T02:59:59.999Z';
  // 2026-11-30T03:00:00.000Z ya es 30-11-2026 00:00:00.000 en Chile (UTC-3)
  const inicioDia30 = '2026-11-30T03:00:00.000Z';

  const rango29 = obtenerRangoDiaChile('2026-11-29T15:00:00.000Z');
  assert.equal(rango29.inicio.toISOString(), '2026-11-29T03:00:00.000Z');
  assert.equal(rango29.fin.toISOString(), '2026-11-30T02:59:59.999Z');

  assert.equal(esMismoDiaChile('2026-11-29T03:00:00.000Z', finDia29), true);
  assert.equal(esMismoDiaChile(finDia29, inicioDia30), false);
});

test('fechaChile: parseo de YYYY-MM-DD puro no desplaza el día hacia atrás y maneja valores inválidos', () => {
  assert.equal(formatearFechaChile('2026-11-29'), '29-11-2026');
  assert.equal(parsearFecha(''), null);
  assert.equal(parsearFecha('fecha-invalida'), null);
  assert.equal(parsearDatetimeLocalChile('invalida'), null);
  assert.equal(formatearFechaChile(null, {}, 'N/D'), 'N/D');
  assert.equal(
    crearInstanteDesdeHorarioChile(2026, 6, 15, 0, 0, 0, 0).toISOString(),
    '2026-06-15T04:00:00.000Z',
  );
});

test('fechaChile: obtenerRangosRapidosChile usa el día de Santiago incluso de madrugada UTC', () => {
  // 2026-11-30T01:00:00.000Z en UTC ya es lunes 30, pero en Chile sigue siendo domingo 29-11-2026 22:00
  const rangos = obtenerRangosRapidosChile(new Date('2026-11-30T01:00:00.000Z'));
  assert.deepEqual(rangos.hoy, { inicio: '2026-11-29', fin: '2026-11-29' });
  assert.deepEqual(rangos.semana, { inicio: '2026-11-23', fin: '2026-11-29' });
  assert.deepEqual(rangos.mes, { inicio: '2026-11-01', fin: '2026-11-30' });
  assert.deepEqual(rangos.proximos30, { inicio: '2026-11-29', fin: '2026-12-29' });
});

test('auditoriaService: formatearFechaHoraAuditoria usa es-CL y America/Santiago', () => {
  const resultado = formatearFechaHoraAuditoria('2026-11-30T01:15:42.000Z');
  assert.equal(resultado.fecha, '29-11-2026');
  assert.equal(resultado.hora, '22:15:42');
});

test('cobertura global: no quedan llamadas directas a toLocaleDateString/toLocaleTimeString/toLocaleString sobre Date ni Intl.DateTimeFormat fuera de fechaChile.js', () => {
  const recorrer = (dir) => {
    const entradas = fs.readdirSync(dir, { withFileTypes: true });
    let archivos = [];
    for (const entrada of entradas) {
      const ruta = path.join(dir, entrada.name);
      if (entrada.isDirectory()) {
        archivos = archivos.concat(recorrer(ruta));
      } else if (
        /\.(js|jsx|mjs)$/.test(entrada.name) &&
        !entrada.name.endsWith('.test.mjs') &&
        entrada.name !== 'fechaChile.js'
      ) {
        archivos.push(ruta);
      }
    }
    return archivos;
  };

  const archivosFuente = recorrer(SRC_DIR);
  const infracciones = [];

  for (const archivo of archivosFuente) {
    const contenido = fs.readFileSync(archivo, 'utf8');
    const rel = path.relative(SRC_DIR, archivo);

    if (/\.toLocaleDateString\s*\(/.test(contenido)) {
      infracciones.push(`${rel}: uso directo de toLocaleDateString()`);
    }
    if (/\.toLocaleTimeString\s*\(/.test(contenido)) {
      infracciones.push(`${rel}: uso directo de toLocaleTimeString()`);
    }
    if (/new\s+Date\([^)]*\)\s*\.toLocaleString\s*\(/.test(contenido)) {
      infracciones.push(`${rel}: uso directo de new Date(...).toLocaleString()`);
    }
    if (/new\s+Intl\.DateTimeFormat\s*\(/.test(contenido)) {
      infracciones.push(`${rel}: uso directo de Intl.DateTimeFormat() fuera de fechaChile.js`);
    }
  }

  assert.deepEqual(
    infracciones,
    [],
    `Todos los formateos de fecha/hora deben pasar por src/utils/fechaChile.js:\n${infracciones.join('\n')}`,
  );
});
