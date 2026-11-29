'use strict';

const fs = require('node:fs');
const path = require('node:path');

function leerClaveEnvRaiz(claveBuscada) {
  const rutaEnv = path.resolve(__dirname, '..', '..', '.env');
  if (!fs.existsSync(rutaEnv)) return '';
  const lineas = fs.readFileSync(rutaEnv, 'utf8').split(/\r?\n/);
  for (const l of lineas) {
    const t = l.trim();
    if (!t || t.startsWith('#')) continue;
    const idx = t.indexOf('=');
    if (idx <= 0) continue;
    if (t.slice(0, idx).trim() === claveBuscada) {
      return t.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
    }
  }
  return '';
}

const GATEWAY_URL = process.env.GATEWAY_URL || 'http://localhost:3000';
const SEED_EMAIL = process.env.LOAD_TEST_EMAIL || 'reportante.demo@ejemplo.local';
const SEED_PASSWORD =
  process.env.LOAD_TEST_PASSWORD ||
  process.env.SEED_DEFAULT_PASSWORD ||
  leerClaveEnvRaiz('SEED_DEFAULT_PASSWORD');

// Códigos QR semilla usados solo como respaldo para resolver activos reales vía API
// (nunca se fijan UUIDs: se consultan al Gateway para tolerar BD recreadas).
const CODIGOS_QR_RESPALDO = (
  process.env.LOAD_TEST_QR_CODES || 'UCT-PRJ-01,UCT-PRJ-02,UCT-PRJ-03,UCT-PRJ-04,UCT-PC-01'
)
  .split(',')
  .map((c) => c.trim())
  .filter(Boolean);

const PRIORIDADES = ['media', 'media', 'alta', 'baja', 'critica'];
const ETIQUETA_PRUEBA = 'Prueba estres TAL-10';

let tokenPromise = null;
let cachedToken = process.env.LOAD_TEST_JWT || null;
let activosPromise = null;
let requestCounter = 0;

async function fetchSeedToken() {
  if (cachedToken) {
    return cachedToken;
  }
  if (!tokenPromise) {
    tokenPromise = (async () => {
      const response = await fetch(`${GATEWAY_URL}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: SEED_EMAIL,
          password: SEED_PASSWORD,
        }),
      });

      if (!response.ok) {
        const text = await response.text();
        throw new Error(`Error autenticando usuario seed (${response.status}): ${text}`);
      }

      const data = await response.json();
      const token = data.token || data.accessToken || data.access_token;
      if (!token) {
        throw new Error('La respuesta de login no incluyó un token JWT válido.');
      }
      cachedToken = token;
      return cachedToken;
    })();
  }
  return tokenPromise;
}

function normalizarActivo(item) {
  const id = item?.id_activo || item?.id;
  const codigoQr = item?.codigo_qr || item?.codigoQr;
  return id && codigoQr ? { id_activo: id, codigo_qr: codigoQr } : null;
}

async function cargarActivosReales(token) {
  const cabeceras = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
  const activos = [];

  // 1) Inventario real paginado (GET /api/v1/activos)
  try {
    const respuesta = await fetch(`${GATEWAY_URL}/api/v1/activos?limit=50`, { headers: cabeceras });
    if (respuesta.ok) {
      const cuerpo = await respuesta.json();
      const lista = cuerpo?.datos || cuerpo?.data || (Array.isArray(cuerpo) ? cuerpo : []);
      for (const item of lista) {
        const activo = normalizarActivo(item);
        if (activo && String(item?.estado || 'OPERATIVO').toUpperCase() !== 'DADO_DE_BAJA') {
          activos.push(activo);
        }
      }
    }
  } catch {
    // Se intenta el respaldo por código QR
  }

  // 2) Respaldo: resolver cada QR semilla con GET /api/v1/activos/validar-qr
  if (activos.length === 0) {
    for (const codigo of CODIGOS_QR_RESPALDO) {
      try {
        const respuesta = await fetch(
          `${GATEWAY_URL}/api/v1/activos/validar-qr?codigoQr=${encodeURIComponent(codigo)}`,
          { headers: cabeceras },
        );
        if (!respuesta.ok) continue;
        const cuerpo = await respuesta.json();
        const activo = normalizarActivo(cuerpo?.activo);
        if (activo) activos.push(activo);
      } catch {
        // continuar con el siguiente código
      }
    }
  }

  if (activos.length === 0) {
    throw new Error(
      'No fue posible obtener activos reales desde el Gateway (GET /api/v1/activos ni validar-qr).',
    );
  }
  return activos;
}

function obtenerActivos(token) {
  if (!activosPromise) {
    activosPromise = cargarActivosReales(token).catch((err) => {
      activosPromise = null;
      throw err;
    });
  }
  return activosPromise;
}

function prepararContextoConcurrencia(requestParams, context, ee, next) {
  fetchSeedToken()
    .then(async (token) => {
      const activos = await obtenerActivos(token);
      requestCounter += 1;
      const activo = activos[requestCounter % activos.length];
      const prioridad = PRIORIDADES[requestCounter % PRIORIDADES.length];

      context.vars.jwt_token = token;
      context.vars.id_activo = activo.id_activo;
      context.vars.codigo_qr = activo.codigo_qr;
      // Etiqueta fija para poder identificar y depurar los registros generados por la prueba
      context.vars.titulo = `${ETIQUETA_PRUEBA} #${requestCounter}`;
      context.vars.descripcion = `Incidencia generada en prueba de concurrencia 50 req/s (#${requestCounter}).`;
      context.vars.prioridad = prioridad;

      return next();
    })
    .catch((err) => next(err));
}

/**
 * Credenciales para la prueba de rate limit: cada ruta de login usa su propio formato de payload
 * (/auth/login => { email, password }; /autenticacion/inicio-sesion => { correo, contrasena }).
 */
function prepararCredencialesRateLimit(context, ee, next) {
  context.vars.email_prueba = SEED_EMAIL;
  context.vars.password_incorrecta = 'password_incorrecto_tal10';
  return next();
}

module.exports = {
  prepararContextoConcurrencia,
  prepararCredencialesRateLimit,
};
