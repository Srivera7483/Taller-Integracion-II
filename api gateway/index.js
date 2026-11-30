require('dotenv').config();

const Fastify = require('fastify');
const proxy = require('@fastify/http-proxy');
const fastifyCors = require('@fastify/cors');
const rateLimit = require('@fastify/rate-limit');
const RateLimitStore = require('./rate-limit-store');
const KillSwitchManager = require('./kill-switch');
const { AuditLogger } = require('./audit-logger');
const { Server: IoServer } = require('socket.io');
const { io: createIoClient } = require('socket.io-client');
const { attachRedisAdapter } = require('./redis-adapter');
const { createDailyJsonLogStream, SENSITIVE_REDACT_PATHS } = require('./daily-logger');
const jwt = require('jsonwebtoken');

const DEFAULT_PROXY_TIMEOUT_MS = 15_000;

const PROXY_TIMEOUT_ERROR_CODES = new Set([
    'FST_REPLY_FROM_TIMEOUT',
    'FST_REPLY_FROM_GATEWAY_TIMEOUT',
    'FST_REPLY_FROM_HTTP_REQUEST_TIMEOUT',
    'FST_REPLY_FROM_HTTP2_REQUEST_TIMEOUT',
    'FST_REPLY_FROM_HTTP2_SESSION_TIMEOUT',
    'UND_ERR_CONNECT_TIMEOUT',
    'UND_ERR_HEADERS_TIMEOUT',
    'UND_ERR_BODY_TIMEOUT',
    'ETIMEDOUT',
]);

const resolveProxyTimeoutMs = (value) => {
    if (value === undefined || value === null || value === '') {
        return DEFAULT_PROXY_TIMEOUT_MS;
    }
    const parsed = Number(value);
    const integerMs = Math.floor(parsed);
    return Number.isFinite(parsed) && integerMs > 0 ? integerMs : DEFAULT_PROXY_TIMEOUT_MS;
};

const isProxyTimeoutError = (rawError) => {
    const err = rawError?.error || rawError;
    const cause = err?.cause;
    return Boolean(
        err?.statusCode === 504 ||
            cause?.statusCode === 504 ||
            PROXY_TIMEOUT_ERROR_CODES.has(err?.code) ||
            PROXY_TIMEOUT_ERROR_CODES.has(cause?.code)
    );
};

const DEFAULT_ALLOWED_ORIGINS = [
    'http://localhost:5173',
    'http://localhost:4173',
    'http://localhost:3000',
    'http://127.0.0.1:5173',
    'http://127.0.0.1:3000',
    'http://localhost:8081',
    'http://localhost:19006',
    'capacitor://localhost',
    'ionic://localhost',
];

const getAllowedOrigins = (customOrigins) => {
    const rawOrigins = customOrigins ?? process.env.CORS_ORIGINS ?? process.env.CORS_ALLOWED_ORIGINS;
    if (!rawOrigins) {
        return DEFAULT_ALLOWED_ORIGINS;
    }
    if (Array.isArray(rawOrigins)) {
        return rawOrigins;
    }
    return String(rawOrigins)
        .split(',')
        .map((origin) => origin.trim())
        .filter((origin) => origin.length > 0);
};

const getTrustProxy = (value) => {
    if (typeof value !== 'string') {
        return value ?? false;
    }

    const trimmed = value.trim();
    if (!trimmed || trimmed.toLowerCase() === 'false') {
        return false;
    }
    if (trimmed.toLowerCase() === 'true') {
        return true;
    }
    if (/^\d+$/.test(trimmed)) {
        return Number.parseInt(trimmed, 10);
    }

    const trustedProxies = trimmed
        .split(',')
        .map((proxyAddress) => proxyAddress.trim())
        .filter(Boolean);

    if (trustedProxies.length === 0 || trustedProxies[0].toLowerCase() === 'false') {
        return false;
    }

    return trustedProxies.length === 1 ? trustedProxies[0] : trustedProxies;
};

/**
 * Extrae el token JWT del handshake de Socket.io priorizando:
 * 1. socket.handshake.auth.token (enviado por socket.io-client vía opción auth)
 * 2. Cabecera Authorization: Bearer ...
 * 3. Parámetro query ?token=...
 * 4. Cookie HttpOnly (access_token o token)
 * @param {Object} socket - Instancia de socket de Socket.io
 * @returns {string|null} - El token JWT limpio o null si no se encuentra
 */
const extractTokenFromHandshake = (socket) => {
    const handshake = socket?.handshake || {};

    // 1. Prioridad máxima: socket.handshake.auth.token
    if (handshake.auth && typeof handshake.auth.token === 'string' && handshake.auth.token.trim()) {
        const rawAuthToken = handshake.auth.token.trim();
        return /^Bearer\s+/i.test(rawAuthToken)
            ? rawAuthToken.replace(/^Bearer\s+/i, '').trim()
            : rawAuthToken;
    }

    // 2. Fallback: Cabecera Authorization: Bearer ...
    const authHeader = handshake.headers?.authorization;
    if (typeof authHeader === 'string' && /^Bearer\s+/i.test(authHeader)) {
        const bearerToken = authHeader.replace(/^Bearer\s+/i, '').trim();
        if (bearerToken) return bearerToken;
    }

    // 3. Fallback: Parámetro ?token=...
    const queryToken = handshake.query?.token;
    if (queryToken) {
        const resolved = Array.isArray(queryToken) ? queryToken[0] : queryToken;
        if (typeof resolved === 'string' && resolved.trim()) {
            return resolved.trim();
        }
    }

    // 4. Fallback: Cookie (access_token o token)
    const cookieHeader = handshake.headers?.cookie;
    if (typeof cookieHeader === 'string' && cookieHeader.trim()) {
        for (const fragment of cookieHeader.split(';')) {
            const [rawName, ...rest] = fragment.trim().split('=');
            if (rawName === 'access_token' || rawName === 'token') {
                const cookieVal = decodeURIComponent(rest.join('=').trim());
                if (cookieVal) return cookieVal;
            }
        }
    }

    return null;
};

/**
 * Verifica criptográficamente y decodifica un token JWT de acceso.
 * Lanza error con err.data = { code: 4401 } si falta, expiró, firma inválida o es un refresh token.
 * @param {string} token - El token JWT
 * @param {string} jwtSecret - Secreto compartido con ms-auth
 * @returns {Object} - Payload verificado del JWT
 */
const verifyJWT = (token, jwtSecret) => {
    if (!token) {
        const err = new Error('Token de acceso requerido');
        err.data = { code: 4401 };
        throw err;
    }

    let payload;
    try {
        payload = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] });
    } catch (err) {
        err.data = { code: 4401 };
        throw err;
    }

    if (payload?.tokenUse !== 'access') {
        const err = new Error('Tipo de token inválido para WebSocket: se requiere access token');
        err.data = { code: 4401 };
        throw err;
    }

    return payload;
};

const normalizarRolSinTildes = (rolRaw) =>
    String(rolRaw || '')
        .trim()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase();

const ROLES_COORDINADORES = new Set(['COORDINADOR', 'SUPERVISOR', 'ADMINISTRADOR']);
const ROLES_AUTENTICADOS_INCIDENCIAS = new Set([
    'REPORTANTE',
    'TECNICO',
    'SUPERVISOR',
    'COORDINADOR',
    'ADMINISTRADOR',
]);

const esUsuarioCoordinador = (user) => {
    if (!user) return false;
    const perms = Array.isArray(user.permissions) ? user.permissions : [];
    // Si el JWT incluye explícitamente el arreglo permissions (incluso vacío tras revocación en BD), PBAC prevalece sobre el rol.
    if (user.hasExplicitPermissions || perms.length > 0) {
        return (
            perms.includes('COORDINADOR') ||
            perms.includes('ordenes:asignar') ||
            perms.includes('incidencias:clasificar_prioridad') ||
            perms.includes('usuarios:gestionar')
        );
    }
    const rol = normalizarRolSinTildes(user.rol);
    return ROLES_COORDINADORES.has(rol);
};

const tieneAccesoLecturaIncidencias = (user) => {
    if (!user) return false;
    const perms = Array.isArray(user.permissions) ? user.permissions : [];
    if (user.hasExplicitPermissions || perms.length > 0) {
        return perms.includes('incidencias:ver');
    }
    const rol = normalizarRolSinTildes(user.rol);
    return ROLES_AUTENTICADOS_INCIDENCIAS.has(rol);
};

/**
 * Valida mediante PBAC si un socket autenticado puede suscribirse a una sala específica.
 * Previene escalación horizontal/vertical por spoofing de nombres de sala o roles.
 */
const esSalaAutorizadaPBAC = (roomName, user) => {
    if (typeof roomName !== 'string') return false;
    const cleanRoom = roomName.trim();
    if (!cleanRoom) return false;

    if (cleanRoom === 'coordinadores') {
        return esUsuarioCoordinador(user);
    }

    if (cleanRoom.startsWith('rol_')) {
        const targetRol = normalizarRolSinTildes(cleanRoom.slice(4));
        const userRol = normalizarRolSinTildes(user?.rol);
        return Boolean(userRol) && userRol === targetRol;
    }

    if (cleanRoom === 'incidencias') {
        return tieneAccesoLecturaIncidencias(user);
    }

    if (cleanRoom.startsWith('incidencia_') || cleanRoom.startsWith('edificio_')) {
        const suffix = cleanRoom.slice(cleanRoom.indexOf('_') + 1).trim();
        return Boolean(suffix) && tieneAccesoLecturaIncidencias(user);
    }

    return false;
};

const buildGateway = (options = {}) => {
    let dailyLogStream = null;
    let fastifyLoggerOption = options.logger;
    if (fastifyLoggerOption === undefined) {
        dailyLogStream = createDailyJsonLogStream({
            prefix: 'gateway',
            logDir: options.logDir,
            retentionDays: options.logRetentionDays,
            fileEnabled: options.logToFile,
        });
        fastifyLoggerOption = {
            level: options.logLevel || process.env.LOG_LEVEL || 'info',
            redact: {
                paths: SENSITIVE_REDACT_PATHS,
                censor: '[REDACTED]',
            },
            stream: dailyLogStream,
        };
    }

    const fastify = Fastify({
        logger: fastifyLoggerOption,
        trustProxy: getTrustProxy(options.trustProxy ?? process.env.GATEWAY_TRUST_PROXY),
    });
    fastify.dailyLogStream = dailyLogStream;

    const killSwitch = options.killSwitchManager || new KillSwitchManager(options);
    fastify.killSwitch = killSwitch;

    const activosTargetUrl = options.activosUrl || process.env.MS_ACTIVOS_URL || 'http://localhost:3003';
    const incidenciasTargetUrl = options.incidenciasUrl || process.env.MS_INCIDENCIAS_URL || 'http://localhost:3002';
    const authTargetUrl = options.authUrl || process.env.MS_AUTH_URL || 'http://localhost:3001';
    const notificacionesTargetUrl =
        options.notificacionesUrl || process.env.MS_NOTIFICACIONES_URL || 'http://127.0.0.1:3004';

    const auditLogger =
        options.auditLogger ||
        new AuditLogger({
            ...options,
            authUrl: authTargetUrl,
            incidenciasUrl: incidenciasTargetUrl,
            activosUrl: activosTargetUrl,
            notificacionesUrl: notificacionesTargetUrl,
            adminApiKey: killSwitch.adminApiKey,
            fastifyLogger: fastify.log,
        });
    fastify.auditLogger = auditLogger;

    const AUDIT_START_NS = Symbol('auditStartNs');

    // TAL-4 & TAL-178: Hook de inicio de petición (marca temporal de alta resolución + Kill Switch)
    fastify.addHook('onRequest', async (request, reply) => {
        if (auditLogger.isMutatingMethod(request.method)) {
            request[AUDIT_START_NS] = process.hrtime.bigint();
        }

        // Compatibilidad: Redirige internamente rutas /api/* a /api/v1/*
        if (request.raw.url && /^\/api\/(?!v1(\/|$))/.test(request.raw.url)) {
            request.raw.url = request.raw.url.replace(/^\/api\//, '/api/v1/');
        }

        if (killSwitch.isBlocked(request.method, request.url)) {
            const status = killSwitch.getStatus();
            reply
                .code(503)
                .header('X-Kill-Switch', 'true')
                .send({
                    statusCode: 503,
                    error: 'Service Unavailable',
                    mensaje: status.motivo,
                    motivo: status.motivo,
                    killSwitch: true,
                    servicios_afectados: status.servicios_afectados,
                    fecha_activacion: status.fecha_activacion,
                });
            return reply;
        }
    });

    // TAL-178: Registro estructurado no bloqueante (< 2 ms) de transacciones mutantes (POST, PUT, PATCH, DELETE)
    fastify.addHook('onResponse', async (request, reply) => {
        if (auditLogger.isMutatingMethod(request.method)) {
            auditLogger.recordTransaction(request, reply, request[AUDIT_START_NS]);
        }
    });

    const rawGlobalMax = Number(
        options.globalRateLimitMax ?? process.env.RATE_LIMIT_GLOBAL_MAX ?? 200
    );
    const rawGlobalWindowMs = Number(
        options.globalRateLimitWindowMs ?? process.env.RATE_LIMIT_GLOBAL_WINDOW_MS ?? 60 * 1000
    );

    const gatewayJwtSecret =
        options.jwtSecret ||
        process.env.JWT_SECRET ||
        (process.env.NODE_ENV === 'production' ? '' : 'super_secret_key_change_me');

    const resolveGlobalRateLimitKey = (request) => {
        const authorizationHeader = request?.headers?.authorization;
        if (
            gatewayJwtSecret &&
            typeof authorizationHeader === 'string' &&
            /^Bearer\s+/i.test(authorizationHeader)
        ) {
            const bearerToken = authorizationHeader.replace(/^Bearer\s+/i, '').trim();
            if (bearerToken) {
                try {
                    const payload = verifyJWT(bearerToken, gatewayJwtSecret);
                    const subjectId = payload?.sub || payload?.userId;
                    if (subjectId) {
                        return `user:${subjectId}`;
                    }
                } catch {
                    // Token inválido o expirado: recurre al límite por IP para evitar evasión con tokens forjados.
                }
            }
        }
        return `ip:${request.ip}`;
    };

    const buildRateLimitErrorResponse = (request, context) => {
        const retrySecs = Math.max(1, Math.ceil((context?.ttl || 60_000) / 1000));
        const mensaje = `Demasiadas solicitudes desde esta dirección IP. Intente nuevamente en ${retrySecs} segundos.`;
        return {
            statusCode: 429,
            error: 'Too Many Requests',
            codigo: 'LIMITE_TASA_EXCEDIDO',
            mensaje,
            message: mensaje,
            timestamp: new Date().toISOString(),
            path: String(request?.url || '/').split('?')[0],
        };
    };

    // Cuota global en ventana corta por usuario autenticado (o IP si es anónimo), manteniendo el login estricto por IP.
    fastify.register(rateLimit, {
        global: true,
        max: Number.isFinite(rawGlobalMax) && rawGlobalMax > 0 ? rawGlobalMax : 200,
        timeWindow: Number.isFinite(rawGlobalWindowMs) && rawGlobalWindowMs > 0 ? rawGlobalWindowMs : 60 * 1000,
        keyGenerator: resolveGlobalRateLimitKey,
        allowList: (request) => {
            if (request.method === 'OPTIONS') {
                return true;
            }
            const url = request.raw?.url || request.url || '';
            return (
                url === '/' ||
                url.startsWith('/health') ||
                url.startsWith('/api/v1/health') ||
                url.startsWith('/api/v1/kill-switch')
            );
        },
        store: RateLimitStore,
        errorResponseBuilder: buildRateLimitErrorResponse,
    });

    fastify.get('/', async () => ({ status: 'OK' }));
    fastify.get('/health', async () => ({
        status: 'UP',
        uptime: process.uptime(),
        timestamp: new Date().toISOString(),
    }));
    fastify.get('/api/v1/health', async () => ({
        status: 'UP',
        uptime: process.uptime(),
        timestamp: new Date().toISOString(),
    }));

    // TAL-4: Endpoint de consulta de estado del Kill Switch para Frontend (TAL-188)
    const getKillSwitchStatus = async (request, reply) => {
        const status = killSwitch.getStatus();
        if (status.activo) {
            reply.header('X-Kill-Switch', 'true');
        }
        return status;
    };
    fastify.get('/api/v1/kill-switch', getKillSwitchStatus);
    fastify.get('/api/v1/kill-switch/status', getKillSwitchStatus);

    // TAL-4: Endpoint de control para ADMINISTRADOR
    const updateKillSwitchStatus = async (request, reply) => {
        const auth = killSwitch.verifyAdminAuth(request);
        if (!auth.authorized) {
            return reply.code(403).send({
                statusCode: 403,
                error: 'Forbidden',
                mensaje: auth.error,
            });
        }

        const body = request.body || {};
        const nuevoEstado = killSwitch.setKillSwitch({
            activo: body.activo,
            motivo: body.motivo,
            servicios_afectados: body.servicios_afectados,
        });

        fastify.log.warn(
            { killSwitch: nuevoEstado },
            `[KILL-SWITCH] Estado modificado por administrador: activo=${nuevoEstado.activo}`
        );

        return reply.code(200).send({
            statusCode: 200,
            message: 'Estado del Kill Switch actualizado exitosamente',
            status: nuevoEstado,
        });
    };
    fastify.post('/api/v1/kill-switch', updateKillSwitchStatus);
    fastify.post('/api/v1/admin/kill-switch', updateKillSwitchStatus);
    fastify.put('/api/v1/kill-switch', updateKillSwitchStatus);

    // TAL-178: Consulta administrativa paginada de auditoría y salud de microservicios (PBAC)
    fastify.get('/api/v1/auditoria', async (request, reply) => {
        const authResult = auditLogger.authorizeAuditAccess(request);
        if (!authResult.authorized) {
            const nowIso = new Date().toISOString();
            return reply.code(authResult.statusCode).send({
                statusCode: authResult.statusCode,
                error: authResult.error,
                codigo: authResult.codigo,
                mensaje: authResult.mensaje,
                message: authResult.mensaje,
                timestamp: nowIso,
                path: '/api/v1/auditoria',
            });
        }

        const query = request.query || {};
        const resultadoLogs = auditLogger.queryLogs(query);
        const rawInc = String(query.includeHealth ?? 'true').trim().toLowerCase();
        const includeHealth = rawInc !== 'false' && rawInc !== '0';
        const forceRefresh = String(query.forceRefresh ?? 'false').trim().toLowerCase() === 'true';
        const servicios = includeHealth
            ? await auditLogger.checkMicroservicesHealth({ forceRefresh })
            : null;

        return reply.code(200).send({
            ...resultadoLogs,
            ...(servicios ? { servicios } : {}),
        });
    });

    const proxyTimeoutMs = resolveProxyTimeoutMs(
        options.proxyTimeoutMs ?? process.env.GATEWAY_PROXY_TIMEOUT_MS
    );
    fastify.proxyTimeoutMs = proxyTimeoutMs;

    const formatTimeoutLabel = (ms) => (ms % 1000 === 0 ? `${ms / 1000}s` : `${ms}ms`);

    const handleProxyError = (reply, error) => {
        if (isProxyTimeoutError(error)) {
            fastify.log.warn(
                { err: error?.error || error, timeoutMs: proxyTimeoutMs },
                'Tiempo de espera agotado al esperar respuesta del microservicio de destino'
            );
            reply.code(504).send({
                statusCode: 504,
                error: 'Gateway Timeout',
                message: `El microservicio de destino excedió el tiempo máximo de respuesta (${formatTimeoutLabel(proxyTimeoutMs)}).`,
            });
            return;
        }

        fastify.log.error(error, 'Fallo al conectar con el microservicio de destino');
        reply.code(502).send({
            error: 'Bad Gateway',
            message: 'El microservicio de destino se encuentra apagado o inaccesible en este momento.',
        });
    };

    const registerServiceProxy = (proxyConfig) =>
        fastify.register(proxy, {
            undici: {
                connectTimeout: proxyTimeoutMs,
                headersTimeout: proxyTimeoutMs,
                bodyTimeout: proxyTimeoutMs,
            },
            destroyAgent: true,
            ...proxyConfig,
            replyOptions: {
                timeout: proxyTimeoutMs,
                onError: handleProxyError,
                ...(proxyConfig.replyOptions || {}),
            },
        });

    const isOriginAllowed = (origin) => {
        // Solicitudes sin cabecera Origin (apps móviles nativas, curl, healthchecks, llamadas internas)
        if (!origin) {
            return true;
        }
        const normalizedOrigin = String(origin).trim().replace(/\/+$/, '');
        if (!normalizedOrigin) {
            return false;
        }
        const currentAllowed = getAllowedOrigins(options.corsOrigins);
        return currentAllowed.some((allowed) => {
            const normalizedAllowed = String(allowed || '').trim().replace(/\/+$/, '');
            if (!normalizedAllowed) {
                return false;
            }
            if (normalizedAllowed === '*') {
                // Con credentials: true no se permite wildcard reflejado en producción
                return process.env.NODE_ENV !== 'production';
            }
            return normalizedAllowed === normalizedOrigin;
        });
    };

    fastify.register(fastifyCors, {
        origin: (origin, callback) => {
            callback(null, isOriginAllowed(origin));
        },
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'],
        credentials: true,
        maxAge: 600,
        exposedHeaders: [
            'Content-Disposition',
            'X-Kill-Switch',
            'Retry-After',
            'X-RateLimit-Limit',
            'X-RateLimit-Remaining',
            'X-RateLimit-Reset',
        ],
    });

    registerServiceProxy({
        upstream: options.activosUrl || process.env.MS_ACTIVOS_URL || 'http://localhost:3003',
        prefix: '/api/v1/activos',
        rewritePrefix: '/api/v1/activos',
    });

    registerServiceProxy({
        upstream: options.activosUrl || process.env.MS_ACTIVOS_URL || 'http://localhost:3003',
        prefix: '/api/v1/mantenimientos',
        rewritePrefix: '/api/v1/mantenimientos',
    });

    registerServiceProxy({
        upstream: options.incidenciasUrl || process.env.MS_INCIDENCIAS_URL || 'http://localhost:3002',
        prefix: '/api/v1/incidencias',
        rewritePrefix: '/api/v1/incidencias',
    });

    // TAL-128: Proxy transparente para estadísticas de incidencias (MTTR e indicadores)
    registerServiceProxy({
        upstream: options.incidenciasUrl || process.env.MS_INCIDENCIAS_URL || 'http://localhost:3002',
        prefix: '/api/v1/estadisticas',
        rewritePrefix: '/api/v1/estadisticas',
    });

    registerServiceProxy({
        upstream: options.incidenciasUrl || process.env.MS_INCIDENCIAS_URL || 'http://localhost:3002',
        prefix: '/api/v1/ordenes-trabajo',
        rewritePrefix: '/api/v1/ordenes-trabajo',
    });

    registerServiceProxy({
        upstream: options.incidenciasUrl || process.env.MS_INCIDENCIAS_URL || 'http://localhost:3002',
        prefix: '/api/v1/estados-incidencia',
        rewritePrefix: '/api/v1/estados-incidencia',
    });

    registerServiceProxy({
        upstream: options.incidenciasUrl || process.env.MS_INCIDENCIAS_URL || 'http://localhost:3002',
        prefix: '/api/v1/tipos-evidencia',
        rewritePrefix: '/api/v1/tipos-evidencia',
    });

    registerServiceProxy({
        upstream: options.incidenciasUrl || process.env.MS_INCIDENCIAS_URL || 'http://localhost:3002',
        prefix: '/api/v1/sincronizacion',
        rewritePrefix: '/api/v1/sincronizacion',
    });

    const authUrl = options.authUrl || process.env.MS_AUTH_URL || 'http://localhost:3001';
    const loginRoutes = ['/login', '/login/', '/inicio-sesion', '/inicio-sesion/'];
    const loginRateLimitConfig = {
        max: 5,
        timeWindow: 15 * 60 * 1000,
        groupId: 'auth-login-dual',
        keyGenerator: (request) => request.ip,
        errorResponseBuilder: buildRateLimitErrorResponse,
    };

    registerServiceProxy({
        upstream: authUrl,
        prefix: '/api/v1/auth',
        routes: loginRoutes,
        httpMethods: ['POST'],
        rewritePrefix: '/auth',
        config: {
            rateLimit: loginRateLimitConfig,
        },
    });

    registerServiceProxy({
        upstream: authUrl,
        prefix: '/api/v1/auth',
        rewritePrefix: '/auth',
    });

    registerServiceProxy({
        upstream: authUrl,
        prefix: '/api/v1/autenticacion',
        routes: loginRoutes,
        httpMethods: ['POST'],
        rewritePrefix: '/autenticacion',
        config: {
            rateLimit: loginRateLimitConfig,
        },
    });

    registerServiceProxy({
        upstream: authUrl,
        prefix: '/api/v1/autenticacion',
        rewritePrefix: '/autenticacion',
    });

    registerServiceProxy({
        upstream: authUrl,
        prefix: '/api/v1/usuarios',
        rewritePrefix: '/auth/usuarios',
    });

    const verifyProtectedProxyJwt = async (request, reply) => {
        const authHeader = request.headers?.authorization;
        const match = typeof authHeader === 'string' ? authHeader.match(/^Bearer\s+(\S+)$/i) : null;
        const sendUnauthorized = (mensaje) =>
            reply.code(401).send({
                statusCode: 401,
                error: 'Unauthorized',
                codigo: 'NO_AUTENTICADO',
                mensaje,
                message: mensaje,
                timestamp: new Date().toISOString(),
                path: String(request.url || '/').split('?')[0],
            });

        if (!match) {
            return sendUnauthorized('Token de acceso requerido');
        }
        if (!gatewayJwtSecret) {
            return sendUnauthorized('Verificación JWT no disponible en el servidor');
        }

        try {
            const payload = verifyJWT(match[1], gatewayJwtSecret);
            if (payload?.tokenUse && payload.tokenUse !== 'access') {
                return sendUnauthorized('No se permite utilizar un refresh token como token de acceso');
            }
            request.user = payload;
        } catch {
            return sendUnauthorized('Token inválido o expirado');
        }
    };

    registerServiceProxy({
        upstream: options.notificacionesUrl || process.env.MS_NOTIFICACIONES_URL || 'http://127.0.0.1:3004',
        prefix: '/api/v1/notificaciones',
        rewritePrefix: '/notificar',
        preHandler: verifyProtectedProxyJwt,
    });

    // TAL-2: Configuración de Socket.io sobre el servidor HTTP nativo de Fastify
    const io = new IoServer(fastify.server, {
        cors: {
            origin: (origin, callback) => {
                callback(null, isOriginAllowed(origin));
            },
            methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'],
            credentials: true,
        },
        transports: ['websocket', 'polling'],
        allowEIO3: true,
        // Recupera paquetes emitidos durante micro-cortes manteniendo obligatorio el middleware JWT.
        connectionStateRecovery: {
            maxDisconnectionDuration: 2 * 60 * 1000,
            skipMiddlewares: false,
        },
    });

    // 1. Middleware CORS del lado de Socket.io sincronizado con HTTP (rechazo perimetral inmediato)
    io.use((socket, next) => {
        const origin = socket.handshake.headers.origin;
        if (isOriginAllowed(origin)) {
            socket.data.origin = origin;
            return next();
        }
        return next(new Error('[Ciberseguridad - CORS] Origen no autorizado para Socket.io'));
    });

    // 2. Middleware de autenticación JWT y extracción de claims PBAC en handshake (TAL-184)
    io.use((socket, next) => {
        try {
            if (!gatewayJwtSecret) {
                const cfgErr = new Error('JWT_SECRET no configurado en API Gateway');
                cfgErr.data = { code: 4401 };
                return next(cfgErr);
            }

            const token = extractTokenFromHandshake(socket);
            const payload = verifyJWT(token, gatewayJwtSecret);
            const normalizedRol = normalizarRolSinTildes(payload.rol || payload.role || '');

            // Adjuntar claims del JWT verificado — CERO CONFIANZA en parámetros query del cliente
            socket.data.user = {
                sub: payload.sub || payload.userId,
                email: payload.email,
                rol: normalizedRol,
                permissions: Array.isArray(payload.permissions) ? payload.permissions : [],
                hasExplicitPermissions: Array.isArray(payload.permissions),
                userId: payload.userId || payload.sub,
                tokenUse: payload.tokenUse || 'access',
                exp: payload.exp,
                iat: payload.iat,
            };

            return next();
        } catch (err) {
            fastify.log.warn(
                { err: err.message, code: err.data?.code || 4401 },
                `[Socket.io] Fallo en la autenticación JWT para socket ${socket.id}`
            );
            if (!err.data) {
                err.data = { code: 4401 };
            }
            return next(err);
        }
    });

    let upstreamSocket = null;
    let bridgeReauthTimer = null;
    if (options.enableUpstreamSocket) {
        const incidenciasWsUrl = options.incidenciasUrl || process.env.MS_INCIDENCIAS_URL || 'http://localhost:3002';
        const signBridgeJwt = () =>
            gatewayJwtSecret
                ? jwt.sign(
                      {
                          sub: 'api-gateway-bridge',
                          userId: 'api-gateway-bridge',
                          rol: 'ADMINISTRADOR',
                          permissions: ['incidencias:ver', 'ordenes:asignar', 'usuarios:gestionar'],
                          tokenUse: 'access',
                      },
                      gatewayJwtSecret,
                      { algorithm: 'HS256', expiresIn: '15m' }
                  )
                : '';

        upstreamSocket = createIoClient(incidenciasWsUrl, {
            transports: ['websocket', 'polling'],
            reconnection: true,
            reconnectionDelay: 1000,
            reconnectionDelayMax: 5000,
            auth: (cb) => {
                const bridgeToken = signBridgeJwt();
                cb(bridgeToken ? { token: bridgeToken, bearer: `Bearer ${bridgeToken}` } : {});
            },
        });

        // Al conectar o reconectar el puente con ms-incidencias, garantiza la suscripción base y re-sincroniza salas dinámicas activas.
        upstreamSocket.on('connect', () => {
            const salasPuente = new Set(['incidencias', 'coordinadores']);
            const roomsMap = io.sockets?.adapter?.rooms;
            if (roomsMap && typeof roomsMap.keys === 'function') {
                for (const roomName of roomsMap.keys()) {
                    if (
                        typeof roomName === 'string' &&
                        (roomName.startsWith('incidencia_') || roomName.startsWith('edificio_'))
                    ) {
                        salasPuente.add(roomName);
                    }
                }
            }
            upstreamSocket.emit('join_room', { rooms: Array.from(salasPuente) });
        });

        // Renueva el JWT del puente antes de los 15 minutos sin interrumpir la conexión hacia ms-incidencias.
        bridgeReauthTimer = setInterval(() => {
            if (upstreamSocket?.connected) {
                const freshBridgeToken = signBridgeJwt();
                if (freshBridgeToken) {
                    upstreamSocket.emit('reauth', { token: freshBridgeToken });
                }
            }
        }, 12 * 60 * 1000);
        bridgeReauthTimer.unref();

        const eventosActualizadasRecientes = new Set();
        const emitirIncidenciaActualizadaBridge = (payload) => {
            const id = payload?.id_incidencia || payload?.id;
            const esCambioPrioridad = Boolean(
                payload?.cambio_prioridad === true ||
                    payload?.accion === 'CAMBIO_PRIORIDAD' ||
                    payload?.tipo_cambio === 'CAMBIO_PRIORIDAD'
            );
            const esAsignacionOrden = Boolean(
                payload?.tipo_evento === 'ASIGNACION_ORDEN' ||
                    payload?.accion === 'ASIGNACION' ||
                    payload?.accion === 'REASIGNACION' ||
                    payload?.id_orden
            );
            const subTipo = esCambioPrioridad
                ? `prio_${String(payload?.prioridad || '').trim().toLowerCase()}`
                : esAsignacionOrden
                  ? `orden_${payload?.es_reasignacion || payload?.accion === 'REASIGNACION' ? 'reasig' : 'asig'}_${payload?.id_orden || ''}_${payload?.id_tecnico || payload?.usuario_responsable || ''}`
                  : payload?.accion ||
                    payload?.tipo_cambio ||
                    payload?.nuevo_estado ||
                    payload?.estado ||
                    payload?.prioridad ||
                    '';
            const clave = id ? `act:${id}:${subTipo}` : null;
            if (clave) {
                if (eventosActualizadasRecientes.has(clave)) {
                    return;
                }
                eventosActualizadasRecientes.add(clave);
                setTimeout(() => eventosActualizadasRecientes.delete(clave), 3000).unref();
            }

            let emisores = io.to('incidencias').to('coordinadores');
            if (payload?.id_incidencia) {
                emisores = emisores.to(`incidencia_${payload.id_incidencia}`);
            }
            if (payload?.id_edificio) {
                emisores = emisores.to(`edificio_${payload.id_edificio}`);
            }
            emisores.emit('incidencia_actualizada', payload);
        };

        upstreamSocket.on('incidencia_actualizada', emitirIncidenciaActualizadaBridge);

        const eventosNuevasRecientes = new Set();
        const emitirNuevaIncidenciaBridge = (payload) => {
            const id = payload?.id_incidencia || payload?.id;
            const clave = id ? `nueva:${id}` : null;
            if (clave) {
                if (eventosNuevasRecientes.has(clave)) {
                    return;
                }
                eventosNuevasRecientes.add(clave);
                setTimeout(() => eventosNuevasRecientes.delete(clave), 3000).unref();
            }

            let emisoresNueva = io.to('incidencias').to('coordinadores');
            if (payload?.id_edificio) {
                emisoresNueva = emisoresNueva.to(`edificio_${payload.id_edificio}`);
            }
            emisoresNueva.emit('nueva_incidencia', payload);
            emisoresNueva.emit('nueva-incidencia', payload);
        };

        upstreamSocket.on('nueva-incidencia', emitirNuevaIncidenciaBridge);
        upstreamSocket.on('nueva_incidencia', emitirNuevaIncidenciaBridge);
    }

    const anticipoEmisionMs = Number.isFinite(options.tokenExpiryLeadMs)
        ? Math.max(0, options.tokenExpiryLeadMs)
        : 30000;

    io.on('connection', (socket) => {
        // Claims verificados exclusivamente desde el JWT firmado por ms-auth (TAL-184)
        const user = socket.data.user || { sub: 'anonymous', rol: 'ANONIMO', permissions: [] };
        const query = socket.handshake.query || {};

        fastify.log.info(
            `[Socket.io] Cliente conectado: ${socket.id}, user: ${user.sub || 'anonymous'}, rol: ${user.rol}`
        );

        // Sala general de incidencias (validada por PBAC)
        if (tieneAccesoLecturaIncidencias(user)) {
            socket.join('incidencias');
        }

        // Asignación automática de salas de rol y coordinación SOLO desde claims verificados del JWT
        if (esUsuarioCoordinador(user)) {
            socket.join('coordinadores');
        }
        if (user.rol) {
            socket.join(`rol_${user.rol}`);
        }

        // Suscripción contextual opcional de incidencia/edificio si el usuario posee permiso de lectura
        if (query.incidencia && tieneAccesoLecturaIncidencias(user)) {
            const roomInc = `incidencia_${query.incidencia}`;
            socket.join(roomInc);
            upstreamSocket?.emit('join_room', { room: roomInc });
        }
        if (query.edificio && tieneAccesoLecturaIncidencias(user)) {
            const roomEd = `edificio_${query.edificio}`;
            socket.join(roomEd);
            upstreamSocket?.emit('join_room', { room: roomEd });
        }

        // Eventos dinámicos join_room / unirse_sala filtrados estrictamente con PBAC (cero spoofing)
        const handleJoinRoom = (data, ack) => {
            const solicitadas = new Set();

            if (typeof data === 'string' && data.trim()) {
                solicitadas.add(data.trim());
            } else if (data && typeof data === 'object') {
                const roomName = data.room || data.sala;
                if (typeof roomName === 'string' && roomName.trim()) {
                    solicitadas.add(roomName.trim());
                }
                const roomList = Array.isArray(data.rooms)
                    ? data.rooms
                    : Array.isArray(data.salas)
                      ? data.salas
                      : [];
                for (const r of roomList) {
                    if (typeof r === 'string' && r.trim()) {
                        solicitadas.add(r.trim());
                    }
                }
                if (data.id_incidencia) {
                    solicitadas.add(`incidencia_${data.id_incidencia}`);
                }
                if (data.id_edificio) {
                    solicitadas.add(`edificio_${data.id_edificio}`);
                }
                if (data.rol) {
                    const rolSolicitado = normalizarRolSinTildes(data.rol);
                    solicitadas.add(`rol_${rolSolicitado}`);
                    if (ROLES_COORDINADORES.has(rolSolicitado)) {
                        solicitadas.add('coordinadores');
                    }
                }
            }

            const activeUser = socket.data.user || user;
            const salasUnidas = [];
            const salasDenegadas = [];

            for (const candidate of solicitadas) {
                if (esSalaAutorizadaPBAC(candidate, activeUser)) {
                    socket.join(candidate);
                    salasUnidas.push(candidate);
                } else {
                    salasDenegadas.push(candidate);
                }
            }

            const salasDinamicasBridge = salasUnidas.filter(
                (roomName) => roomName.startsWith('incidencia_') || roomName.startsWith('edificio_')
            );
            if (salasDinamicasBridge.length > 0) {
                upstreamSocket?.emit('join_room', { rooms: salasDinamicasBridge });
            }

            const response = {
                status: 'joined',
                rooms: salasUnidas,
                ...(salasDenegadas.length > 0 ? { denied: salasDenegadas } : {}),
            };
            if (typeof ack === 'function') {
                ack(response);
            }
            return response;
        };

        const handleLeaveRoom = (data, ack) => {
            const room = typeof data === 'string' ? data.trim() : String(data?.room || data?.sala || '').trim();
            if (room) {
                socket.leave(room);
                // El puente jamás abandona salas base (coordinadores/incidencias/rol_*) ni salas dinámicas con otros clientes activos.
                const esSalaDinamica = room.startsWith('incidencia_') || room.startsWith('edificio_');
                const clientesRestantes = io.sockets?.adapter?.rooms?.get(room)?.size ?? 0;
                if (esSalaDinamica && clientesRestantes === 0) {
                    upstreamSocket?.emit('leave_room', { room });
                }
                const response = { status: 'left', room };
                if (typeof ack === 'function') {
                    ack(response);
                }
                return response;
            }
            const errResponse = { status: 'error', message: 'Sala no especificada' };
            if (typeof ack === 'function') {
                ack(errResponse);
            }
            return errResponse;
        };

        socket.on('join_room', handleJoinRoom);
        socket.on('unirse_sala', handleJoinRoom);
        socket.on('leave_room', handleLeaveRoom);
        socket.on('dejar_sala', handleLeaveRoom);

        // TAL-184: Temporizador proactivo de expiración ('token_expirado') + corte forzado al vencer ('exp') + re-autenticación en caliente ('reauth')
        const hardExpiryGraceMs = Number.isFinite(options.tokenHardExpiryGraceMs)
            ? Math.max(0, options.tokenHardExpiryGraceMs)
            : 2000;

        const limpiarTimersExpiracion = () => {
            if (socket.data.tokenExpiryTimeout) {
                clearTimeout(socket.data.tokenExpiryTimeout);
                socket.data.tokenExpiryTimeout = null;
            }
            if (socket.data.tokenHardDisconnectTimeout) {
                clearTimeout(socket.data.tokenHardDisconnectTimeout);
                socket.data.tokenHardDisconnectTimeout = null;
            }
        };

        const programarTimersExpiracion = (activeUser) => {
            limpiarTimersExpiracion();
            if (activeUser?.tokenUse !== 'access' || typeof activeUser?.exp !== 'number') {
                return;
            }

            const tiempoHastaExpiracion = activeUser.exp * 1000 - Date.now();
            if (tiempoHastaExpiracion <= 0) {
                socket.disconnect(true);
                return;
            }

            const delayAvisoMs = Math.max(25, tiempoHastaExpiracion - anticipoEmisionMs);
            socket.data.tokenExpiryTimeout = setTimeout(() => {
                const restanteSegundos = Math.max(
                    0,
                    Math.ceil((activeUser.exp * 1000 - Date.now()) / 1000)
                );
                fastify.log.info(`[Socket.io] Emitiendo token_expirado para socket ${socket.id}`);
                socket.emit('token_expirado', {
                    message: 'Su token de acceso está por expirar. Renueve su sesión.',
                    timeRemaining: restanteSegundos,
                    requiresRefresh: true,
                });
            }, delayAvisoMs);

            const delayCorteMs = Math.max(50, tiempoHastaExpiracion + hardExpiryGraceMs);
            socket.data.tokenHardDisconnectTimeout = setTimeout(() => {
                fastify.log.warn(
                    `[Socket.io] Desconectando socket ${socket.id} por vencimiento definitivo del JWT`
                );
                socket.disconnect(true);
            }, delayCorteMs);
        };

        programarTimersExpiracion(user);

        // Renovación de JWT en caliente sobre el mismo socket abierto (cero pérdida de eventos ni salas)
        socket.on('reauth', (data, ack) => {
            const rawNewToken =
                typeof data === 'string'
                    ? data.trim()
                    : typeof data?.token === 'string'
                      ? data.token.trim()
                      : '';
            const cleanToken = /^Bearer\s+/i.test(rawNewToken)
                ? rawNewToken.replace(/^Bearer\s+/i, '').trim()
                : rawNewToken;

            try {
                const newPayload = verifyJWT(cleanToken, gatewayJwtSecret);
                const updatedRol = normalizarRolSinTildes(newPayload.rol || newPayload.role || '');
                const updatedUser = {
                    sub: newPayload.sub || newPayload.userId,
                    email: newPayload.email,
                    rol: updatedRol,
                    permissions: Array.isArray(newPayload.permissions) ? newPayload.permissions : [],
                    hasExplicitPermissions: Array.isArray(newPayload.permissions),
                    userId: newPayload.userId || newPayload.sub,
                    tokenUse: newPayload.tokenUse || 'access',
                    exp: newPayload.exp,
                    iat: newPayload.iat,
                };
                socket.data.user = updatedUser;
                // Reevaluar salas activas tras reauth para expulsar de inmediato salas revocadas (PBAC)
                for (const activeRoom of Array.from(socket.rooms || [])) {
                    if (activeRoom === socket.id) continue;
                    if (!esSalaAutorizadaPBAC(activeRoom, updatedUser)) {
                        socket.leave(activeRoom);
                    }
                }
                if (tieneAccesoLecturaIncidencias(updatedUser)) {
                    socket.join('incidencias');
                }
                if (esUsuarioCoordinador(updatedUser)) {
                    socket.join('coordinadores');
                }
                if (updatedUser.rol) {
                    socket.join(`rol_${updatedUser.rol}`);
                }
                programarTimersExpiracion(updatedUser);
                if (typeof ack === 'function') {
                    ack({ ok: true, exp: updatedUser.exp });
                }
            } catch (err) {
                if (typeof ack === 'function') {
                    ack({ ok: false, code: 4401, message: err.message });
                }
                socket.disconnect(true);
            }
        });

        socket.on('disconnect', (reason) => {
            fastify.log.info(`[Socket.io] Cliente desconectado: ${socket.id}, reason: ${reason}`);
            limpiarTimersExpiracion();
            socket.removeAllListeners();
        });

        socket.on('error', (error) => {
            fastify.log.error(error, `[Socket.io] Error en socket ${socket.id}`);
            socket.disconnect();
        });
    });

    io.emitIncidencias = (event, data) => {
        io.to('incidencias').emit(event, data);
    };

    io.emitToClient = (socketId, event, data) => {
        io.to(socketId).emit(event, data);
    };

    // TAL-209: Inicialización del adaptador de Redis con fallback local
    let redisAdapterState = null;
    fastify.initRedisAdapter = async (redisOptions = {}) => {
        if (redisAdapterState) {
            return redisAdapterState;
        }
        redisAdapterState = await attachRedisAdapter(io, {
            logger: fastify.log,
            ...(options.redis || {}),
            ...redisOptions,
        });
        fastify.redisAdapter = redisAdapterState;
        return redisAdapterState;
    };

    fastify.addHook('onClose', async () => {
        if (bridgeReauthTimer) {
            clearInterval(bridgeReauthTimer);
            bridgeReauthTimer = null;
        }
        if (upstreamSocket) {
            upstreamSocket.removeAllListeners();
            upstreamSocket.disconnect();
        }
        if (redisAdapterState) {
            await redisAdapterState.close();
            redisAdapterState = null;
        }
        await new Promise((resolve) => {
            io.close(() => resolve());
        });
        if (dailyLogStream) {
            await dailyLogStream.close();
            dailyLogStream = null;
        }
    });

    fastify.io = io;
    fastify.fastify = fastify;
    fastify.httpServer = fastify.server;

    return fastify;
};

const start = async () => {
    const fastify = buildGateway({
        enableUpstreamSocket: process.env.GATEWAY_WS_BRIDGE !== 'false',
    });
    const port = Number(process.env.GATEWAY_PORT ?? process.env.PORT ?? 3000);

    try {
        // TAL-209: escuchar HTTP/WS primero y acoplar Redis con timeout acotado (fail-open)
        // para que una caída o latencia de Redis nunca impida el arranque del Gateway.
        await fastify.listen({ port, host: '0.0.0.0' });
        fastify.log.info(`API Gateway y Socket.io ejecutándose en http://localhost:${port}`);
        await fastify.initRedisAdapter().catch((redisErr) => {
            fastify.log.warn(
                `[Socket.io - Redis] Inicialización falló (${redisErr.message}); operando en modo local en memoria.`
            );
        });
    } catch (error) {
        fastify.log.error(error);
        process.exit(1);
    }
};

if (require.main === module) {
    start();
}

module.exports = {
    buildGateway,
    start,
    getAllowedOrigins,
    DEFAULT_ALLOWED_ORIGINS,
    DEFAULT_PROXY_TIMEOUT_MS,
    resolveProxyTimeoutMs,
};