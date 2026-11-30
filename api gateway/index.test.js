const assert = require('node:assert/strict');
const http = require('node:http');
const test = require('node:test');
const {
    buildGateway,
    DEFAULT_ALLOWED_ORIGINS,
    DEFAULT_PROXY_TIMEOUT_MS,
    getAllowedOrigins,
    resolveProxyTimeoutMs,
} = require('./index');
const RateLimitStore = require('./rate-limit-store');

const unavailableServices = {
    activosUrl: 'http://127.0.0.1:1',
    incidenciasUrl: 'http://127.0.0.1:1',
    authUrl: 'http://127.0.0.1:1',
    logger: false,
};

const startTarget = (body) => new Promise((resolve) => {
    const server = http.createServer((request, response) => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ ...body, path: request.url }));
    });
    server.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        resolve({ server, url: `http://127.0.0.1:${port}` });
    });
});

const startNotificationsTarget = () => new Promise((resolve) => {
    const server = http.createServer((request, response) => {
        const chunks = [];
        request.on('data', (chunk) => chunks.push(chunk));
        request.on('end', () => {
            response.writeHead(201, { 'content-type': 'application/json' });
            response.end(JSON.stringify({
                path: request.url,
                payload: JSON.parse(Buffer.concat(chunks).toString()),
            }));
        });
    });
    server.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        resolve({ server, url: `http://127.0.0.1:${port}` });
    });
});

test('el contador restablece el límite al expirar la ventana', (t) => {
    const store = new RateLimitStore();
    t.after(() => clearInterval(store.cleanupTimer));
    const originalNow = Date.now;
    let now = 1_000;
    Date.now = () => now;

    try {
        const results = Array.from({ length: 6 }, () => {
            let result;
            store.incr('192.0.2.20', (error, value) => {
                assert.ifError(error);
                result = value;
            }, 15 * 60 * 1000, 5);
            return result;
        });
        assert.deepEqual(results.map(({ current }) => current), [1, 2, 3, 4, 5, 6]);

        now += 15 * 60 * 1000;
        let expiredWindowResult;
        store.incr('192.0.2.20', (error, result) => {
            assert.ifError(error);
            expiredWindowResult = result;
        }, 15 * 60 * 1000, 5);
        assert.equal(expiredWindowResult.current, 1);
    } finally {
        Date.now = originalNow;
    }
});

test('GET / responde 200 OK', async (t) => {
    const app = buildGateway(unavailableServices);
    t.after(() => app.close());

    const response = await app.inject({ method: 'GET', url: '/' });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { status: 'OK' });
});

test('TAL-180: GET /api/v1/health y GET /health responden 200 UP para heartbeat ping', async (t) => {
    const app = buildGateway(unavailableServices);
    t.after(() => app.close());

    const resApiHealth = await app.inject({ method: 'GET', url: '/api/v1/health' });
    assert.equal(resApiHealth.statusCode, 200);
    const bodyApi = resApiHealth.json();
    assert.equal(bodyApi.status, 'UP');
    assert.ok(typeof bodyApi.uptime === 'number');
    assert.ok(typeof bodyApi.timestamp === 'string');

    const resHealth = await app.inject({ method: 'GET', url: '/health' });
    assert.equal(resHealth.statusCode, 200);
    assert.equal(resHealth.json().status, 'UP');
});

test('redirige activos e incidencias a sus microservicios', async (t) => {
    const activos = await startTarget({ service: 'activos' });
    const incidencias = await startTarget({ service: 'incidencias' });
    const app = buildGateway({
        activosUrl: activos.url,
        incidenciasUrl: incidencias.url,
        logger: false,
    });
    t.after(async () => {
        await app.close();
        activos.server.close();
        incidencias.server.close();
    });

    const activosResponse = await app.inject({ method: 'GET', url: '/api/v1/activos' });
    const mantenimientosResponse = await app.inject({ method: 'GET', url: '/api/v1/mantenimientos' });
    const incidenciasResponse = await app.inject({ method: 'GET', url: '/api/v1/incidencias' });
    const estadisticasResponse = await app.inject({ method: 'GET', url: '/api/v1/estadisticas/tiempo-resolucion' });
    const incidenciasEstadisticasResponse = await app.inject({ method: 'GET', url: '/api/v1/incidencias/estadisticas/tiempo-resolucion' });

    assert.equal(activosResponse.statusCode, 200);
    assert.deepEqual(activosResponse.json(), { service: 'activos', path: '/api/v1/activos' });
    assert.equal(mantenimientosResponse.statusCode, 200);
    assert.deepEqual(mantenimientosResponse.json(), { service: 'activos', path: '/api/v1/mantenimientos' });
    assert.equal(incidenciasResponse.statusCode, 200);
    assert.deepEqual(incidenciasResponse.json(), { service: 'incidencias', path: '/api/v1/incidencias' });
    assert.equal(estadisticasResponse.statusCode, 200);
    assert.deepEqual(estadisticasResponse.json(), { service: 'incidencias', path: '/api/v1/estadisticas/tiempo-resolucion' });
    assert.equal(incidenciasEstadisticasResponse.statusCode, 200);
    assert.deepEqual(incidenciasEstadisticasResponse.json(), { service: 'incidencias', path: '/api/v1/incidencias/estadisticas/tiempo-resolucion' });
});

test('redirige POST de notificaciones al endpoint interno /notificar solo con JWT válido y rechaza con 401 sin autenticación', async (t) => {
    const notificaciones = await startNotificationsTarget();
    const secretPrueba = 'test-notif-jwt-secret';
    const app = buildGateway({
        notificacionesUrl: notificaciones.url,
        jwtSecret: secretPrueba,
        logger: false,
    });
    t.after(async () => {
        await app.close();
        notificaciones.server.close();
    });

    const payload = { destinatario: 'usuario-1', mensaje: 'Prueba' };

    const sinToken = await app.inject({
        method: 'POST',
        url: '/api/v1/notificaciones',
        payload,
    });
    assert.equal(sinToken.statusCode, 401);

    const jwtLib = require('jsonwebtoken');
    const refreshToken = jwtLib.sign(
        { sub: 'usr-1', rol: 'SUPERVISOR', tokenUse: 'refresh' },
        secretPrueba,
        { expiresIn: '15m' },
    );
    const conRefresh = await app.inject({
        method: 'POST',
        url: '/api/v1/notificaciones',
        headers: { authorization: `Bearer ${refreshToken}` },
        payload,
    });
    assert.equal(conRefresh.statusCode, 401);

    const accessToken = jwtLib.sign(
        { sub: 'usr-1', rol: 'SUPERVISOR', tokenUse: 'access' },
        secretPrueba,
        { expiresIn: '15m' },
    );
    const response = await app.inject({
        method: 'POST',
        url: '/api/v1/notificaciones',
        headers: { authorization: `Bearer ${accessToken}` },
        payload,
    });

    assert.equal(response.statusCode, 201);
    assert.deepEqual(response.json(), { path: '/notificar', payload });
});

test('limita a cinco los intentos de login por IP sin restringir otras rutas', async (t) => {
    const auth = await startTarget({ service: 'auth' });
    const app = buildGateway({
        ...unavailableServices,
        authUrl: auth.url,
    });
    t.after(async () => {
        await app.close();
        auth.server.close();
    });

    const loginAttempts = [];
    for (let attempt = 0; attempt < 5; attempt += 1) {
        loginAttempts.push(await app.inject({
            method: 'POST',
            url: '/api/v1/auth/login',
            payload: { email: 'admin@test.com', password: 'wrong-password' },
        }));
    }

    const sixthAttempt = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'admin@test.com', password: 'wrong-password' },
    });
    const otherAuthRoute = await app.inject({ method: 'GET', url: '/api/v1/auth/me' });
    const health = await app.inject({ method: 'GET', url: '/' });

    assert.deepEqual(loginAttempts.map((response) => response.statusCode), [200, 200, 200, 200, 200]);
    assert.equal(sixthAttempt.statusCode, 429);
    assert.equal(otherAuthRoute.statusCode, 200);
    assert.equal(health.statusCode, 200);
});

test('mantiene contadores independientes por IP y no limita otros métodos', async (t) => {
    const auth = await startTarget({ service: 'auth' });
    const app = buildGateway({
        ...unavailableServices,
        authUrl: auth.url,
    });
    t.after(async () => {
        await app.close();
        auth.server.close();
    });

    for (let attempt = 0; attempt < 5; attempt += 1) {
        await app.inject({
            method: 'POST',
            url: '/api/v1/auth/login',
            remoteAddress: '192.0.2.10',
            payload: { email: 'admin@test.com', password: 'wrong-password' },
        });
    }

    const blockedClient = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        remoteAddress: '192.0.2.10',
        payload: { email: 'admin@test.com', password: 'wrong-password' },
    });
    const differentClient = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        remoteAddress: '192.0.2.11',
        payload: { email: 'admin@test.com', password: 'wrong-password' },
    });
    const differentMethod = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/login',
        remoteAddress: '192.0.2.10',
    });

    assert.equal(blockedClient.statusCode, 429);
    assert.equal(differentClient.statusCode, 200);
    assert.equal(differentMethod.statusCode, 200);
});

test('solo aplica a la ruta exacta de login e incluye query string en el mismo límite', async (t) => {
    const auth = await startTarget({ service: 'auth' });
    const app = buildGateway({
        ...unavailableServices,
        authUrl: auth.url,
    });
    t.after(async () => {
        await app.close();
        auth.server.close();
    });

    const loginAttempts = [];
    for (let attempt = 0; attempt < 5; attempt += 1) {
        loginAttempts.push(await app.inject({
            method: 'POST',
            url: `/api/v1/auth/login?source=${attempt}`,
            payload: { email: 'admin@test.com', password: 'wrong-password' },
        }));
    }

    const sixthAttempt = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login?source=sixth',
        payload: { email: 'admin@test.com', password: 'wrong-password' },
    });
    const nestedRoute = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login/extra',
        payload: { email: 'admin@test.com', password: 'wrong-password' },
    });

    assert.deepEqual(loginAttempts.map((response) => response.statusCode), [200, 200, 200, 200, 200]);
    assert.equal(sixthAttempt.statusCode, 429);
    assert.equal(sixthAttempt.json().statusCode, 429);
    assert.equal(sixthAttempt.headers['retry-after'] !== undefined, true);
    assert.equal(nestedRoute.statusCode, 200);
});

test('no permite evadir el límite falsificando X-Forwarded-For', async (t) => {
    const auth = await startTarget({ service: 'auth' });
    const app = buildGateway({
        ...unavailableServices,
        authUrl: auth.url,
    });
    t.after(async () => {
        await app.close();
        auth.server.close();
    });

    for (let attempt = 1; attempt <= 5; attempt += 1) {
        await app.inject({
            method: 'POST',
            url: '/api/v1/auth/login',
            headers: { 'x-forwarded-for': `198.51.100.${attempt}` },
            payload: { email: 'admin@test.com', password: 'wrong-password' },
        });
    }

    const sixthAttempt = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: { 'x-forwarded-for': '198.51.100.6' },
        payload: { email: 'admin@test.com', password: 'wrong-password' },
    });

    assert.equal(sixthAttempt.statusCode, 429);
});

test('las solicitudes a otras rutas de Auth no consumen la cuota de login', async (t) => {
    const auth = await startTarget({ service: 'auth' });
    const app = buildGateway({
        ...unavailableServices,
        authUrl: auth.url,
    });
    t.after(async () => {
        await app.close();
        auth.server.close();
    });

    for (let attempt = 0; attempt < 6; attempt += 1) {
        const refresh = await app.inject({
            method: 'POST',
            url: '/api/v1/auth/refresh',
            payload: {},
        });
        assert.equal(refresh.statusCode, 200);
    }

    const loginAttempts = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
        loginAttempts.push(await app.inject({
            method: 'POST',
            url: '/api/v1/auth/login',
            payload: { email: 'admin@test.com', password: 'wrong-password' },
        }));
    }

    assert.deepEqual(loginAttempts.map((response) => response.statusCode), [
        200, 200, 200, 200, 200, 429,
    ]);
});

test('respeta el límite ante una ráfaga concurrente desde la misma IP', async (t) => {
    const auth = await startTarget({ service: 'auth' });
    const app = buildGateway({
        ...unavailableServices,
        authUrl: auth.url,
    });
    t.after(async () => {
        await app.close();
        auth.server.close();
    });

    const responses = await Promise.all(
        Array.from({ length: 20 }, () => app.inject({
            method: 'POST',
            url: '/api/v1/auth/login?source=concurrent-test',
            payload: { email: 'admin@test.com', password: 'wrong-password' },
        })),
    );

    assert.deepEqual(
        responses.map((response) => response.statusCode).sort((a, b) => a - b),
        [...Array(5).fill(200), ...Array(15).fill(429)].sort((a, b) => a - b),
    );
    assert.ok(responses.filter((response) => response.statusCode === 429)
        .every((response) => response.headers['retry-after'] !== undefined));
});

test('usa la IP reenviada cuando el proxy está explícitamente confiado', async (t) => {
    const auth = await startTarget({ service: 'auth' });
    const app = buildGateway({
        ...unavailableServices,
        authUrl: auth.url,
        trustProxy: '127.0.0.1',
    });
    t.after(async () => {
        await app.close();
        auth.server.close();
    });

    const makeLoginRequest = (clientIp) => app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: { 'x-forwarded-for': clientIp },
        payload: { email: 'admin@test.com', password: 'wrong-password' },
    });

    for (let attempt = 0; attempt < 5; attempt += 1) {
        assert.equal((await makeLoginRequest('198.51.100.10')).statusCode, 200);
    }

    assert.equal((await makeLoginRequest('198.51.100.10')).statusCode, 429);
    assert.equal((await makeLoginRequest('198.51.100.11')).statusCode, 200);
});

test('los proxies devuelven 502 y el Gateway sigue disponible', async (t) => {
    const app = buildGateway(unavailableServices);
    t.after(() => app.close());

    const activos = await app.inject({ method: 'GET', url: '/api/v1/activos' });
    const incidencias = await app.inject({ method: 'GET', url: '/api/v1/incidencias' });
    const health = await app.inject({ method: 'GET', url: '/' });

    assert.equal(activos.statusCode, 502);
    assert.equal(incidencias.statusCode, 502);
    assert.equal(health.statusCode, 200);
});

// TAL-4: Pruebas del Middleware / Guardián de Kill Switch (JWT firmado HS256 + PBAC)
const createMockJwt = (role, permissionsOverride = undefined) => {
    const nodeCrypto = require('node:crypto');
    const secret = process.env.JWT_SECRET || 'super_secret_key_change_me';
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const permissions =
        permissionsOverride !== undefined
            ? permissionsOverride
            : role === 'ADMINISTRADOR'
              ? ['incidencias:ver', 'activos:gestionar', 'estadisticas:ver', 'reportes:exportar', 'usuarios:ver', 'usuarios:gestionar']
              : ['incidencias:ver', 'incidencias:crear', 'incidencias:resolver'];
    const payload = Buffer.from(
        JSON.stringify({
            sub: 'u-admin-1',
            userId: 'u-admin-1',
            rol: role,
            email: 'admin@uct.cl',
            permissions,
            tokenUse: 'access',
            exp: Math.floor(Date.now() / 1000) + 3600,
        }),
    ).toString('base64url');
    const sig = nodeCrypto.createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
    return `${header}.${payload}.${sig}`;
};

test('TAL-4: GET /api/v1/kill-switch expone el estado actual para frontend (TAL-188)', async (t) => {
    const app = buildGateway({
        ...unavailableServices,
        killSwitchEnabled: false,
    });
    t.after(() => app.close());

    const res = await app.inject({ method: 'GET', url: '/api/v1/kill-switch' });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.activo, false);
    assert.ok(body.motivo);
    assert.equal(res.headers['x-kill-switch'], undefined);
});

test('TAL-4: Kill Switch activo deniega operaciones de escritura con HTTP 503, cabecera X-Kill-Switch y motivo', async (t) => {
    const customReason = 'Mantenimiento crítico de emergencia en base de datos PostgreSQL.';
    const app = buildGateway({
        ...unavailableServices,
        killSwitchEnabled: true,
        killSwitchReason: customReason,
    });
    t.after(() => app.close());

    // 1. POST debe ser denegado con 503
    const postRes = await app.inject({
        method: 'POST',
        url: '/api/v1/incidencias',
        payload: { titulo: 'Falla', descripcion: 'Prueba' },
    });
    assert.equal(postRes.statusCode, 503);
    assert.equal(postRes.headers['x-kill-switch'], 'true');
    const postBody = JSON.parse(postRes.body);
    assert.equal(postBody.error, 'Service Unavailable');
    assert.equal(postBody.killSwitch, true);
    assert.equal(postBody.motivo, customReason);

    // 2. PUT debe ser denegado con 503
    const putRes = await app.inject({
        method: 'PUT',
        url: '/api/v1/incidencias/123/estado',
        payload: { id_estado: 2 },
    });
    assert.equal(putRes.statusCode, 503);
    assert.equal(putRes.headers['x-kill-switch'], 'true');

    // 3. PATCH debe ser denegado con 503
    const patchRes = await app.inject({
        method: 'PATCH',
        url: '/api/v1/ordenes-trabajo/456',
        payload: { diagnostico: 'test' },
    });
    assert.equal(patchRes.statusCode, 503);
    assert.equal(patchRes.headers['x-kill-switch'], 'true');

    // 4. DELETE debe ser denegado con 503
    const deleteRes = await app.inject({
        method: 'DELETE',
        url: '/api/v1/incidencias/789',
    });
    assert.equal(deleteRes.statusCode, 503);
    assert.equal(deleteRes.headers['x-kill-switch'], 'true');
});

test('TAL-4: Kill Switch activo permite operaciones de lectura segura (GET)', async (t) => {
    const incidenciasTarget = await startTarget({ servicio: 'incidencias', status: 'OK' });
    const app = buildGateway({
        ...unavailableServices,
        incidenciasUrl: incidenciasTarget.url,
        killSwitchEnabled: true,
    });
    t.after(async () => {
        await app.close();
        incidenciasTarget.server.close();
    });

    // Petición GET pasa a través del proxy sin ser bloqueada por el Kill Switch
    const getRes = await app.inject({ method: 'GET', url: '/api/v1/incidencias' });
    assert.equal(getRes.statusCode, 200);
    const body = JSON.parse(getRes.body);
    assert.equal(body.servicio, 'incidencias');
});

test('TAL-4: Rutas de autenticación (login) no son bloqueadas para permitir acceso administrativo', async (t) => {
    const authTarget = await startTarget({ token: 'mock-jwt-token' });
    const app = buildGateway({
        ...unavailableServices,
        authUrl: authTarget.url,
        killSwitchEnabled: true,
    });
    t.after(async () => {
        await app.close();
        authTarget.server.close();
    });

    const loginRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'admin@uct.cl', password: 'password123' },
    });
    // Pasa al upstream de Auth (no es bloqueado con 503)
    assert.equal(loginRes.statusCode, 200);
});

test('TAL-4: Endpoint de control administrativo requiere rol ADMINISTRADOR o clave de emergencia', async (t) => {
    const app = buildGateway({
        ...unavailableServices,
        killSwitchEnabled: false,
        adminApiKey: 'secret-key-123',
    });
    t.after(() => app.close());

    // 1. Intento sin credenciales -> 403 Forbidden
    const unauthRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/kill-switch',
        payload: { activo: true },
    });
    assert.equal(unauthRes.statusCode, 403);

    // 2. Intento con rol TECNICO (no admin) -> 403 Forbidden
    const tecnicoRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/kill-switch',
        headers: { authorization: `Bearer ${createMockJwt('TECNICO')}` },
        payload: { activo: true },
    });
    assert.equal(tecnicoRes.statusCode, 403);

    // 2b. Intento con JWT sin firma válida (forjado) -> 403 Forbidden
    const forgedPayload = Buffer.from(JSON.stringify({ rol: 'ADMINISTRADOR', permissions: ['usuarios:gestionar'] })).toString('base64url');
    const forgedRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/kill-switch',
        headers: { authorization: `Bearer eyJhbGciOiJIUzI1NiJ9.${forgedPayload}.firmaInvalida` },
        payload: { activo: true },
    });
    assert.equal(forgedRes.statusCode, 403);

    // 2c. Intento con JWT firmado de ADMINISTRADOR pero con permisos PBAC revocados ([]) -> 403 Forbidden
    const revokedAdminRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/kill-switch',
        headers: { authorization: `Bearer ${createMockJwt('ADMINISTRADOR', [])}` },
        payload: { activo: true },
    });
    assert.equal(revokedAdminRes.statusCode, 403);

    // 3. Con rol ADMINISTRADOR -> 200 OK
    const adminRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/kill-switch',
        headers: { authorization: `Bearer ${createMockJwt('ADMINISTRADOR')}` },
        payload: { activo: true, motivo: 'Suspensión manual por administrador' },
    });
    assert.equal(adminRes.statusCode, 200);
    const adminBody = JSON.parse(adminRes.body);
    assert.equal(adminBody.status.activo, true);
    assert.equal(adminBody.status.motivo, 'Suspensión manual por administrador');

    // 4. Con clave administrativa de emergencia en cabecera -> 200 OK
    const apiKeyRes = await app.inject({
        method: 'POST',
        url: '/api/v1/kill-switch',
        headers: { 'x-admin-key': 'secret-key-123' },
        payload: { activo: false },
    });
    assert.equal(apiKeyRes.statusCode, 200);
    const apiKeyBody = JSON.parse(apiKeyRes.body);
    assert.equal(apiKeyBody.status.activo, false);
});

test('TAL-4: Desactivar el Kill Switch reanuda inmediatamente las operaciones de escritura', async (t) => {
    const incidenciasTarget = await startTarget({ creada: true });
    const app = buildGateway({
        ...unavailableServices,
        incidenciasUrl: incidenciasTarget.url,
        killSwitchEnabled: true,
    });
    t.after(async () => {
        await app.close();
        incidenciasTarget.server.close();
    });

    // 1. Inicialmente activo -> POST bloqueado con 503
    const blockedRes = await app.inject({
        method: 'POST',
        url: '/api/v1/incidencias',
        payload: { titulo: 'Falla' },
    });
    assert.equal(blockedRes.statusCode, 503);

    // 2. Desactivar Kill Switch vía endpoint de control con JWT ADMINISTRADOR
    const deactRes = await app.inject({
        method: 'POST',
        url: '/api/v1/kill-switch',
        headers: { authorization: `Bearer ${createMockJwt('ADMINISTRADOR')}` },
        payload: { activo: false },
    });
    assert.equal(deactRes.statusCode, 200);

    // 3. Verificar estado expuesto para frontend -> activo: false
    const statusRes = await app.inject({ method: 'GET', url: '/api/v1/kill-switch' });
    const statusBody = JSON.parse(statusRes.body);
    assert.equal(statusBody.activo, false);

    // 4. Reanuda automáticamente: POST ahora pasa exitosamente al upstream
    const allowedRes = await app.inject({
        method: 'POST',
        url: '/api/v1/incidencias',
        payload: { titulo: 'Falla' },
    });
    assert.equal(allowedRes.statusCode, 200);
    assert.equal(JSON.parse(allowedRes.body).creada, true);
});

// TAL-2 & TAL-184: Pruebas de Sincronización WebSockets, Handshake JWT y Salas PBAC en Tiempo Real
const { io: createSocketClient } = require('socket.io-client');
const jwt = require('jsonwebtoken');

const TEST_WS_JWT_SECRET = 'test-ws-jwt-secret-tal-184';

const signTestWsToken = (overrides = {}, signOptions = {}) => {
    const payload = {
        sub: 'usr-coord-01',
        userId: 'usr-coord-01',
        email: 'supervisor.demo@ejemplo.local',
        rol: 'SUPERVISOR',
        permissions: ['incidencias:ver', 'ordenes:asignar'],
        tokenUse: 'access',
        ...overrides,
    };
    return jwt.sign(payload, TEST_WS_JWT_SECRET, { expiresIn: '15m', ...signOptions });
};

test('TAL-2 (CA-1): Cliente web autenticado establece conexión WebSocket estable y recibe eventos de la sala incidencias y directos', async (t) => {
    const app = buildGateway({
        ...unavailableServices,
        jwtSecret: TEST_WS_JWT_SECRET,
        corsOrigins: ['http://localhost:5173'],
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address();

    t.after(async () => {
        await app.close();
    });

    const token = signTestWsToken({ sub: 'tecnico-01', rol: 'COORDINADOR' });

    await new Promise((resolve, reject) => {
        const client = createSocketClient(`http://127.0.0.1:${port}`, {
            auth: { token },
            query: { userId: 'tecnico-01', rol: 'COORDINADOR', edificio: 'ed-1' },
            transports: ['websocket', 'polling'],
            extraHeaders: { origin: 'http://localhost:5173' },
        });

        client.on('connect_error', (err) => {
            client.close();
            reject(err);
        });

        client.on('connect', () => {
            assert.ok(client.id);

            let receivedBroadcast = null;
            let receivedDirect = null;

            const checkDone = () => {
                if (receivedBroadcast && receivedDirect) {
                    assert.equal(receivedBroadcast.id, 'inc-100');
                    assert.equal(receivedDirect.mensaje, 'Mensaje directo');
                    client.disconnect();
                    resolve();
                }
            };

            client.on('nueva-incidencia', (payload) => {
                receivedBroadcast = payload;
                checkDone();
            });

            client.on('alerta-directa', (payload) => {
                receivedDirect = payload;
                checkDone();
            });

            app.io.emitIncidencias('nueva-incidencia', { id: 'inc-100', estado: 'PENDIENTE' });
            app.io.emitToClient(client.id, 'alerta-directa', { mensaje: 'Mensaje directo' });
        });
    });
});

test('TAL-2: Middleware CORS de Socket.io rechaza orígenes no autorizados', async (t) => {
    const app = buildGateway({
        ...unavailableServices,
        jwtSecret: TEST_WS_JWT_SECRET,
        corsOrigins: ['http://localhost:5173'],
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address();

    t.after(async () => {
        await app.close();
    });

    await new Promise((resolve, reject) => {
        const unauthorizedClient = createSocketClient(`http://127.0.0.1:${port}`, {
            auth: { token: signTestWsToken() },
            transports: ['websocket', 'polling'],
            reconnection: false,
            extraHeaders: { origin: 'http://sitio-malicioso.evil.com' },
        });

        unauthorizedClient.on('connect', () => {
            unauthorizedClient.close();
            reject(new Error('No debía permitir conectar desde un origen no autorizado'));
        });

        unauthorizedClient.on('connect_error', (err) => {
            assert.ok(err.message.includes('Origen no autorizado') || err.message.includes('websocket error'));
            unauthorizedClient.close();
            resolve();
        });
    });
});

test('TAL-2 (CA-2): Soporta unión dinámica de salas (join_room/leave_room), reconexión limpia y cierre de descriptores sin fugas de memoria', async (t) => {
    const app = buildGateway({
        ...unavailableServices,
        jwtSecret: TEST_WS_JWT_SECRET,
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address();

    t.after(async () => {
        await app.close();
    });

    const client = createSocketClient(`http://127.0.0.1:${port}`, {
        auth: { token: signTestWsToken({ rol: 'SUPERVISOR' }) },
        transports: ['websocket', 'polling'],
        extraHeaders: { origin: 'http://localhost:5173' },
    });

    await new Promise((resolve, reject) => {
        client.on('connect_error', reject);
        client.on('connect', resolve);
    });

    const firstSocketId = client.id;
    assert.ok(app.io.sockets.sockets.has(firstSocketId));

    const joinAck = await new Promise((resolve) => {
        client.emit('join_room', { id_incidencia: '42', rol: 'SUPERVISOR' }, resolve);
    });
    assert.equal(joinAck.status, 'joined');
    assert.ok(joinAck.rooms.includes('incidencia_42'));
    assert.ok(joinAck.rooms.includes('coordinadores'));

    const leaveAck = await new Promise((resolve) => {
        client.emit('leave_room', { room: 'incidencia_42' }, resolve);
    });
    assert.equal(leaveAck.status, 'left');

    // Desconexión limpia y verificación de liberación del descriptor en el servidor
    await new Promise((resolve) => {
        app.io.sockets.sockets.get(firstSocketId).on('disconnect', () => {
            setImmediate(resolve);
        });
        client.disconnect();
    });

    assert.equal(app.io.sockets.sockets.has(firstSocketId), false);
});

test('TAL-184 (CA-1): Rechaza conexiones WebSocket anónimas, con firma inválida, expiradas o con refresh token devolviendo código 4401', async (t) => {
    const app = buildGateway({
        ...unavailableServices,
        jwtSecret: TEST_WS_JWT_SECRET,
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address();

    t.after(async () => {
        await app.close();
    });

    const assertRejected4401 = (socketOptions) =>
        new Promise((resolve, reject) => {
            const client = createSocketClient(`http://127.0.0.1:${port}`, {
                transports: ['websocket'],
                reconnection: false,
                extraHeaders: { origin: 'http://localhost:5173' },
                ...socketOptions,
            });
            client.on('connect', () => {
                client.close();
                reject(new Error('No debía aceptar un handshake no autenticado o inválido'));
            });
            client.on('connect_error', (err) => {
                assert.equal(err.data?.code, 4401);
                client.close();
                resolve();
            });
        });

    // 1. Anónimo (sin token)
    await assertRejected4401({});
    // 2. Firma inválida
    const badSigToken = jwt.sign({ sub: 'u-1', rol: 'ADMINISTRADOR', tokenUse: 'access' }, 'wrong-secret');
    await assertRejected4401({ auth: { token: badSigToken } });
    // 3. Token expirado
    const expiredToken = signTestWsToken({}, { expiresIn: '-10s' });
    await assertRejected4401({ auth: { token: expiredToken } });
    // 4. Refresh token intentando abrir WebSocket
    const refreshTok = signTestWsToken({ tokenUse: 'refresh' });
    await assertRejected4401({ auth: { token: refreshTok } });
    // 5. Token sin claim tokenUse explícito
    const tokenSinTipo = jwt.sign(
        { sub: 'usr-sin-tipo', rol: 'REPORTANTE', permissions: ['incidencias:ver'] },
        TEST_WS_JWT_SECRET,
        { algorithm: 'HS256', expiresIn: '5m' }
    );
    await assertRejected4401({ auth: { token: tokenSinTipo } });
    // 6. Prefijo bearer en minúsculas (RFC 6750) debe aceptarse
    const tokenValido = signTestWsToken({ sub: 'usr-bearer-lower', rol: 'TECNICO' });
    await new Promise((resolve, reject) => {
        const clienteBearer = createSocketClient(`http://127.0.0.1:${port}`, {
            auth: { token: `bearer ${tokenValido}` },
            transports: ['websocket'],
            reconnection: false,
            extraHeaders: { origin: 'http://localhost:5173' },
        });
        clienteBearer.on('connect_error', (errorConexion) => {
            clienteBearer.close();
            reject(errorConexion);
        });
        clienteBearer.on('connect', () => {
            clienteBearer.close();
            resolve();
        });
    });
});

test('TAL-184 (CA-2): Asigna salas usando únicamente claims del JWT e impide spoofing de rol o sala coordinadores', async (t) => {
    const app = buildGateway({
        ...unavailableServices,
        jwtSecret: TEST_WS_JWT_SECRET,
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address();

    t.after(async () => {
        await app.close();
    });

    const reportanteToken = signTestWsToken({
        sub: 'usr-rep-99',
        rol: 'REPORTANTE',
        permissions: ['incidencias:crear', 'incidencias:ver'],
    });

    const client = createSocketClient(`http://127.0.0.1:${port}`, {
        auth: { token: reportanteToken },
        // Intento malicioso de spoofing por query
        query: { rol: 'ADMINISTRADOR', userId: 'spoofed-admin' },
        transports: ['websocket'],
        extraHeaders: { origin: 'http://localhost:5173' },
    });

    await new Promise((resolve, reject) => {
        client.on('connect_error', reject);
        client.on('connect', resolve);
    });

    const serverSocket = app.io.sockets.sockets.get(client.id);
    assert.equal(serverSocket.data.user.sub, 'usr-rep-99');
    assert.equal(serverSocket.data.user.rol, 'REPORTANTE');
    assert.equal(serverSocket.rooms.has('rol_REPORTANTE'), true);
    assert.equal(serverSocket.rooms.has('rol_ADMINISTRADOR'), false);
    assert.equal(serverSocket.rooms.has('coordinadores'), false);

    // Intento malicioso de unirse a salas privilegiadas mediante join_room
    const ack = await new Promise((resolve) => {
        client.emit(
            'join_room',
            { rooms: ['coordinadores', 'rol_ADMINISTRADOR', 'incidencia_77'], rol: 'SUPERVISOR' },
            resolve
        );
    });

    assert.equal(ack.status, 'joined');
    assert.deepEqual(ack.rooms, ['incidencia_77']);
    assert.ok(ack.denied.includes('coordinadores'));
    assert.ok(ack.denied.includes('rol_ADMINISTRADOR'));
    assert.ok(ack.denied.includes('rol_SUPERVISOR'));
    assert.equal(serverSocket.rooms.has('coordinadores'), false);

    client.disconnect();

    // PBAC estricto: rol con permisos revocados (permissions: []) no debe ingresar a coordinadores ni incidencias
    const supervisorSinPermisos = createSocketClient(`http://127.0.0.1:${port}`, {
        auth: {
            token: signTestWsToken({
                sub: 'usr-revocado-1',
                rol: 'SUPERVISOR',
                permissions: [],
            }),
        },
        transports: ['websocket'],
        reconnection: false,
        extraHeaders: { origin: 'http://localhost:5173' },
    });

    await new Promise((resolve, reject) => {
        supervisorSinPermisos.on('connect_error', reject);
        supervisorSinPermisos.on('connect', resolve);
    });

    const socketRevocado = app.io.sockets.sockets.get(supervisorSinPermisos.id);
    assert.equal(socketRevocado.rooms.has('coordinadores'), false);
    assert.equal(socketRevocado.rooms.has('incidencias'), false);

    const ackRevocado = await new Promise((resolve) => {
        supervisorSinPermisos.emit(
            'join_room',
            { rooms: ['coordinadores', 'incidencias', 'incidencia_55'] },
            resolve
        );
    });
    assert.deepEqual(ackRevocado.rooms, []);
    assert.ok(ackRevocado.denied.includes('coordinadores'));
    assert.ok(ackRevocado.denied.includes('incidencias'));
    assert.ok(ackRevocado.denied.includes('incidencia_55'));
    supervisorSinPermisos.disconnect();

    // Normalización de tildes en rol: 'TÉCNICO' debe resolverse igual que 'TECNICO'
    const tecnicoConTilde = createSocketClient(`http://127.0.0.1:${port}`, {
        auth: {
            token: signTestWsToken({
                sub: 'usr-tec-tilde',
                rol: 'TÉCNICO',
                permissions: ['incidencias:ver'],
            }),
        },
        transports: ['websocket'],
        reconnection: false,
        extraHeaders: { origin: 'http://localhost:5173' },
    });
    await new Promise((resolve, reject) => {
        tecnicoConTilde.on('connect_error', reject);
        tecnicoConTilde.on('connect', resolve);
    });
    const ackTilde = await new Promise((resolve) => {
        tecnicoConTilde.emit('join_room', { rol: 'TÉCNICO' }, resolve);
    });
    assert.ok(ackTilde.rooms.includes('rol_TECNICO'));
    tecnicoConTilde.disconnect();
});

test('TAL-184 (CA-3): Emite proactivamente token_expirado antes del vencimiento del JWT y limpia temporizadores al desconectar', async (t) => {
    const app = buildGateway({
        ...unavailableServices,
        jwtSecret: TEST_WS_JWT_SECRET,
        tokenExpiryLeadMs: 1800,
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address();

    t.after(async () => {
        await app.close();
    });

    const shortLivedToken = signTestWsToken({ sub: 'usr-short-1' }, { expiresIn: '2s' });
    const client = createSocketClient(`http://127.0.0.1:${port}`, {
        auth: { token: shortLivedToken },
        transports: ['websocket'],
        reconnection: false,
        extraHeaders: { origin: 'http://localhost:5173' },
    });

    const aviso = await new Promise((resolve, reject) => {
        client.on('connect_error', reject);
        client.on('token_expirado', (payload) => resolve(payload));
    });

    assert.equal(aviso.requiresRefresh, true);
    assert.ok(typeof aviso.timeRemaining === 'number');
    assert.ok(aviso.message.includes('expirar'));

    const serverSocket = app.io.sockets.sockets.get(client.id);
    await new Promise((resolve) => {
        serverSocket.on('disconnect', () => {
            assert.equal(serverSocket.data.tokenExpiryTimeout, null);
            resolve();
        });
        client.disconnect();
    });
});

test('TAL-19: aplica Rate Limiting global por IP y excluye rutas críticas de health y kill-switch', async (t) => {
    const activos = await startTarget({ service: 'activos' });
    const app = buildGateway({
        ...unavailableServices,
        activosUrl: activos.url,
        globalRateLimitMax: 3,
        globalRateLimitWindowMs: 60_000,
    });
    t.after(async () => {
        await app.close();
        activos.server.close();
    });

    const firstThree = [];
    for (let i = 0; i < 3; i += 1) {
        firstThree.push(await app.inject({
            method: 'GET',
            url: '/api/v1/activos',
            remoteAddress: '198.51.100.50',
        }));
    }
    const fourthBlocked = await app.inject({
        method: 'GET',
        url: '/api/v1/activos',
        remoteAddress: '198.51.100.50',
    });
    const body429 = fourthBlocked.json();
    assert.equal(body429.statusCode, 429);
    assert.ok(body429.mensaje);
    assert.ok(body429.message);
    assert.ok(body429.timestamp);
    assert.equal(body429.path, '/api/v1/activos');
    const exemptHealth = await app.inject({
        method: 'GET',
        url: '/api/v1/health',
        remoteAddress: '198.51.100.50',
    });
    const exemptKillSwitch = await app.inject({
        method: 'GET',
        url: '/api/v1/kill-switch/status',
        remoteAddress: '198.51.100.50',
    });

    assert.deepEqual(firstThree.map((r) => r.statusCode), [200, 200, 200]);
    assert.equal(fourthBlocked.statusCode, 429);
    assert.equal(exemptHealth.statusCode, 200);
    assert.equal(exemptKillSwitch.statusCode, 200);
});

test('TAL-126: protege también la ruta móvil POST /api/v1/autenticacion/inicio-sesion con límite de 5 intentos', async (t) => {
    const auth = await startTarget({ service: 'auth-mobile' });
    const app = buildGateway({
        ...unavailableServices,
        authUrl: auth.url,
    });
    t.after(async () => {
        await app.close();
        auth.server.close();
    });

    const attempts = [];
    for (let i = 0; i < 5; i += 1) {
        attempts.push(await app.inject({
            method: 'POST',
            url: '/api/v1/autenticacion/inicio-sesion',
            remoteAddress: '198.51.100.77',
            payload: { correo: 'tecnico@uct.cl', contrasena: 'err' },
        }));
    }
    const sixth = await app.inject({
        method: 'POST',
        url: '/api/v1/autenticacion/inicio-sesion',
        remoteAddress: '198.51.100.77',
        payload: { correo: 'tecnico@uct.cl', contrasena: 'err' },
    });

    assert.deepEqual(attempts.map((r) => r.statusCode), [200, 200, 200, 200, 200]);
    assert.equal(sixth.statusCode, 429);
});

test('TAL-138: permite orígenes de cliente móvil (Capacitor/Ionic) y Vite preview en la configuración CORS', () => {
    assert.ok(DEFAULT_ALLOWED_ORIGINS.includes('capacitor://localhost'));
    assert.ok(DEFAULT_ALLOWED_ORIGINS.includes('ionic://localhost'));
    assert.ok(DEFAULT_ALLOWED_ORIGINS.includes('http://localhost:4173'));
    assert.deepEqual(
        getAllowedOrigins('http://localhost:5173, capacitor://localhost'),
        ['http://localhost:5173', 'capacitor://localhost']
    );
});

// ============================================================================
// TAL-178: Pruebas de Capa de Registro de Auditoría de Transacciones (Kubero-ready)
// ============================================================================
const { AuditLogger } = require('./audit-logger');

test('TAL-178 (CA-1): Registra transacciones mutantes (POST, PUT, PATCH, DELETE) con < 2 ms de sobrecarga, sin credenciales y encola hacia auditoria.queue', async (t) => {
    const authTarget = await startTarget({ service: 'auth' });
    const incidenciasTarget = await startTarget({ service: 'incidencias' });
    const activosTarget = await startTarget({ service: 'activos' });

    const eventosAuditoriaRecibidos = [];
    const notificacionesAuditServer = http.createServer((req, res) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
            if (req.method === 'POST' && req.url === '/eventos/auditoria') {
                eventosAuditoriaRecibidos.push(JSON.parse(Buffer.concat(chunks).toString()));
                res.writeHead(200, { 'content-type': 'application/json' });
                res.end(JSON.stringify({ status: 'publicado' }));
                return;
            }
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ status: 'UP' }));
        });
    });
    await new Promise((resolve) => notificacionesAuditServer.listen(0, '127.0.0.1', resolve));
    const notifPort = notificacionesAuditServer.address().port;

    const app = buildGateway({
        jwtSecret: TEST_WS_JWT_SECRET,
        authUrl: authTarget.url,
        incidenciasUrl: incidenciasTarget.url,
        activosUrl: activosTarget.url,
        notificacionesUrl: `http://127.0.0.1:${notifPort}`,
        logger: false,
    });

    t.after(async () => {
        await app.close();
        authTarget.server.close();
        incidenciasTarget.server.close();
        activosTarget.server.close();
        notificacionesAuditServer.close();
    });

    const supervisorToken = signTestWsToken({
        sub: '11111111-2222-3333-4444-555555555555',
        email: 'supervisor@scgi.local',
        rol: 'SUPERVISOR',
        permissions: ['incidencias:crear', 'incidencias:ver', 'ordenes:asignar'],
    });
    const adminToken = signTestWsToken({
        sub: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        email: 'admin@scgi.local',
        rol: 'ADMINISTRADOR',
        permissions: ['incidencias:ver', 'usuarios:gestionar', 'estadisticas:ver'],
    });

    // 1. Petición GET de lectura NO debe generar entrada de auditoría mutante
    await app.inject({
        method: 'GET',
        url: '/api/v1/incidencias',
        headers: { authorization: `Bearer ${supervisorToken}` },
    });

    // 2. POST de login con credenciales sensibles en body y query param token sensible
    const superSecretPassword = 'ClaveUltraSecretaNoRegistrar!999';
    await app.inject({
        method: 'POST',
        url: `/api/v1/auth/login?token=${superSecretPassword}&origen=web`,
        payload: { email: 'admin@scgi.local', password: superSecretPassword },
    });

    // 3. PUT, PATCH y DELETE autenticados sobre distintos microservicios
    await app.inject({
        method: 'PUT',
        url: '/api/v1/activos/3fa85f64-5717-4562-b3fc-2c963f66afa6',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { nombre: 'Proyector Actualizado' },
    });

    await app.inject({
        method: 'PATCH',
        url: '/api/v1/incidencias/7fa85f64-5717-4562-b3fc-2c963f66afa9/estado',
        headers: { authorization: `Bearer ${supervisorToken}` },
        payload: { id_estado: 2 },
    });

    await app.inject({
        method: 'DELETE',
        url: '/api/v1/usuarios/9fa85f64-5717-4562-b3fc-2c963f66afa0',
        headers: { authorization: `Bearer ${adminToken}` },
    });

    // Esperar despacho microtask fire-and-forget hacia ms-notificaciones (/eventos/auditoria -> auditoria.queue)
    await new Promise((resolve) => setTimeout(resolve, 60));

    const logs = app.auditLogger.getAllNewestFirst();
    assert.equal(logs.length, 4, 'Solo deben registrarse las 4 operaciones mutantes (no GET)');
    assert.deepEqual(
        logs.map((l) => l.metodo),
        ['DELETE', 'PATCH', 'PUT', 'POST']
    );

    // Verificar ausencia total de contraseñas y tokens en los registros serializados
    const serialized = JSON.stringify(logs);
    assert.equal(serialized.includes(superSecretPassword), false);
    assert.equal(serialized.includes(supervisorToken), false);
    assert.equal(serialized.includes(adminToken), false);

    const loginEntry = logs.find((l) => l.accion === 'LOGIN');
    assert.ok(loginEntry);
    assert.ok(loginEntry.ruta.includes('token=[REDACTED]'));
    assert.ok(loginEntry.ruta.includes('origen=web'));
    assert.equal(loginEntry.servicio_destino, 'ms-auth');
    assert.ok(!Number.isNaN(Date.parse(loginEntry.timestamp)));

    const patchEntry = logs.find((l) => l.metodo === 'PATCH');
    assert.equal(patchEntry.servicio_destino, 'ms-incidencias');
    assert.equal(patchEntry.accion, 'CAMBIO_ESTADO');
    assert.equal(patchEntry.id_entidad, '7fa85f64-5717-4562-b3fc-2c963f66afa9');
    assert.equal(patchEntry.usuario.email, 'supervisor@scgi.local');
    assert.equal(patchEntry.usuario.rol, 'SUPERVISOR');

    // Verificar que los 4 eventos llegaron a /eventos/auditoria con formato válido AuditoriaEventoDto
    assert.equal(eventosAuditoriaRecibidos.length, 4);
    for (const dto of eventosAuditoriaRecibidos) {
        assert.ok(dto.accion);
        assert.ok(dto.entidad);
        assert.ok(dto.idEntidad);
        assert.ok(dto.usuarioId);
    }

    // Benchmark CA-1: sobrecarga de recordTransaction < 2 ms promedio
    const benchLogger = new AuditLogger({
        jwtSecret: TEST_WS_JWT_SECRET,
        enableAuditQueueDispatch: false,
    });
    const fakeReq = {
        method: 'POST',
        url: '/api/v1/incidencias',
        ip: '127.0.0.1',
        headers: { authorization: `Bearer ${supervisorToken}` },
    };
    const fakeReply = { statusCode: 201 };
    const iteraciones = 50;
    const t0 = process.hrtime.bigint();
    for (let i = 0; i < iteraciones; i += 1) {
        benchLogger.recordTransaction(fakeReq, fakeReply, process.hrtime.bigint());
    }
    const promedioMs = Number(process.hrtime.bigint() - t0) / 1e6 / iteraciones;
    assert.ok(
        promedioMs < 2,
        `La sobrecarga promedio debe ser < 2 ms (medido: ${promedioMs.toFixed(3)} ms)`
    );
});

test('TAL-178 (Kubero Resiliencia): Limita estrictamente la memoria del buffer circular y no falla si RabbitMQ / ms-notificaciones está caído', async (t) => {
    const incidenciasTarget = await startTarget({ ok: true });
    const app = buildGateway({
        ...unavailableServices,
        jwtSecret: TEST_WS_JWT_SECRET,
        incidenciasUrl: incidenciasTarget.url,
        notificacionesUrl: 'http://127.0.0.1:1', // Simula caída total de ms-notificaciones / RabbitMQ
        maxAuditEntries: 10,
        auditDispatchTimeoutMs: 100,
    });

    t.after(async () => {
        await app.close();
        incidenciasTarget.server.close();
    });

    for (let i = 1; i <= 16; i += 1) {
        const res = await app.inject({
            method: 'POST',
            url: `/api/v1/incidencias?seq=${i}`,
            payload: { titulo: `Incidencia ${i}` },
        });
        assert.equal(res.statusCode, 200);
    }

    await new Promise((resolve) => setTimeout(resolve, 150));

    const stored = app.auditLogger.getAllNewestFirst();
    assert.equal(stored.length, 10, 'El buffer circular nunca debe exceder maxAuditEntries (10)');
    assert.ok(stored[0].ruta.includes('seq=16'), 'El más reciente debe ser seq=16');
    assert.ok(stored[9].ruta.includes('seq=7'), 'Los primeros 6 deben haberse rotado en orden FIFO');
});

test('TAL-178 (CA-2 & CA-3): GET /api/v1/auditoria aplica autorización PBAC (401/403 con esquema Error OpenAPI), filtros/paginación y reporte de salud', async (t) => {
    const authTarget = await startTarget({ service: 'auth' });
    const activosTarget = await startTarget({ service: 'activos' });

    const app = buildGateway({
        ...unavailableServices,
        jwtSecret: TEST_WS_JWT_SECRET,
        authUrl: authTarget.url,
        activosUrl: activosTarget.url,
        notificacionesUrl: 'http://127.0.0.1:1',
        // incidenciasUrl y notificacionesUrl quedan en 127.0.0.1:1 (DOWN) para probar estado DEGRADED
        healthCheckTimeoutMs: 300,
        enableAuditQueueDispatch: false,
    });

    t.after(async () => {
        await app.close();
        authTarget.server.close();
        activosTarget.server.close();
    });

    const reportanteToken = signTestWsToken({
        sub: 'rep-1',
        rol: 'REPORTANTE',
        permissions: ['incidencias:crear', 'incidencias:ver'],
    });
    const supervisorToken = signTestWsToken({
        sub: 'sup-1',
        rol: 'SUPERVISOR',
        permissions: ['incidencias:ver', 'ordenes:asignar', 'mantenimientos:crear'],
    });
    const auditorPbacToken = signTestWsToken({
        sub: 'adm-1',
        email: 'admin@scgi.local',
        rol: 'OPERADOR_ESPECIAL', // Verifica PBAC real por permiso aunque el nombre del rol no sea ADMINISTRADOR
        permissions: ['usuarios:gestionar'],
    });

    // Poblar 3 operaciones mutantes distintas
    await app.inject({
        method: 'POST',
        url: '/api/v1/activos',
        headers: { authorization: `Bearer ${auditorPbacToken}` },
        payload: { nombre: 'Switch Core' },
    });
    await app.inject({
        method: 'DELETE',
        url: '/api/v1/activos/3fa85f64-5717-4562-b3fc-2c963f66afa6',
        headers: { authorization: `Bearer ${auditorPbacToken}` },
    });
    await app.inject({
        method: 'DELETE',
        url: '/api/v1/incidencias/9fa85f64-5717-4562-b3fc-2c963f66afa9', // Fallará con 502 porque incidenciasUrl está apagado
        headers: { authorization: `Bearer ${reportanteToken}` },
    });

    // 1. Sin JWT -> 401 con campos obligatorios del esquema Error de openapi.yaml
    const res401 = await app.inject({ method: 'GET', url: '/api/v1/auditoria' });
    assert.equal(res401.statusCode, 401);
    const body401 = res401.json();
    assert.equal(body401.statusCode, 401);
    assert.ok(body401.mensaje);
    assert.ok(body401.message);
    assert.ok(body401.timestamp);
    assert.equal(body401.path, '/api/v1/auditoria');

    // 2. Con JWT válido pero sin permiso administrativo (REPORTANTE y SUPERVISOR) -> 403
    const res403Rep = await app.inject({
        method: 'GET',
        url: '/api/v1/auditoria',
        headers: { authorization: `Bearer ${reportanteToken}` },
    });
    assert.equal(res403Rep.statusCode, 403);

    const res403Sup = await app.inject({
        method: 'GET',
        url: '/api/v1/auditoria',
        headers: { authorization: `Bearer ${supervisorToken}` },
    });
    assert.equal(res403Sup.statusCode, 403);

    // 3. Con permiso PBAC ('usuarios:gestionar') -> 200 OK con paginación y salud en vivo
    const res200 = await app.inject({
        method: 'GET',
        url: '/api/v1/auditoria?page=1&limit=2',
        headers: { authorization: `Bearer ${auditorPbacToken}` },
    });
    assert.equal(res200.statusCode, 200);
    const body200 = res200.json();
    assert.equal(body200.data.length, 2);
    assert.equal(body200.paginacion.total, 3);
    assert.equal(body200.paginacion.total_paginas, 2);
    assert.equal(body200.paginacion.almacenamiento_efimero, true);

    assert.equal(body200.servicios.estado_general, 'DEGRADED');
    const mapaSalud = Object.fromEntries(
        body200.servicios.microservicios.map((s) => [s.nombre, s])
    );
    assert.equal(mapaSalud['ms-auth'].estado, 'UP');
    assert.equal(mapaSalud['ms-activos'].estado, 'UP');
    assert.equal(mapaSalud['ms-incidencias'].estado, 'DOWN');
    assert.equal(mapaSalud['ms-notificaciones'].estado, 'DOWN');

    // 4. Filtros combinados (statusCode=5xx y servicio=ms-incidencias)
    const resFiltrado = await app.inject({
        method: 'GET',
        url: '/api/v1/auditoria?servicio=ms-incidencias&statusCode=5xx&includeHealth=false',
        headers: { authorization: `Bearer ${auditorPbacToken}` },
    });
    assert.equal(resFiltrado.statusCode, 200);
    const bodyFiltrado = resFiltrado.json();
    assert.equal(bodyFiltrado.data.length, 1);
    assert.equal(bodyFiltrado.data[0].status_code, 502);
    assert.equal(bodyFiltrado.servicios, undefined);
});

test('TAL-184 (CA-3 Extendido): reauth en caliente conserva socket y recibe eventos sin cortes, y el servidor desconecta sockets vencidos', async (t) => {
    const app = buildGateway({
        ...unavailableServices,
        jwtSecret: TEST_WS_JWT_SECRET,
        tokenExpiryLeadMs: 900,
        tokenHardExpiryGraceMs: 250,
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address();

    t.after(async () => {
        await app.close();
    });

    // 1. Socket con reauth en caliente mantiene el mismo socket.id y sigue recibiendo eventos sin pérdida
    const shortToken = signTestWsToken({ sub: 'usr-reauth' }, { expiresIn: '2s' });
    const reauthClient = createSocketClient(`http://127.0.0.1:${port}`, {
        auth: { token: shortToken },
        transports: ['websocket'],
        reconnection: false,
        extraHeaders: { origin: 'http://localhost:5173' },
    });
    await new Promise((resolve, reject) => {
        reauthClient.on('connect_error', reject);
        reauthClient.on('connect', resolve);
    });
    const originalId = reauthClient.id;
    const freshToken = signTestWsToken({ sub: 'usr-reauth' }, { expiresIn: '60s' });
    const reauthAck = await new Promise((resolve) => {
        reauthClient.emit('reauth', { token: freshToken }, resolve);
    });
    assert.equal(reauthAck.ok, true);
    assert.equal(reauthClient.id, originalId);

    const eventoPosterior = await new Promise((resolve) => {
        reauthClient.once('incidencia_actualizada', resolve);
        app.io.emitIncidencias('incidencia_actualizada', {
            id_incidencia: 'inc-reauth-1',
            nuevo_estado: 'EN_PROCESO',
        });
    });
    assert.equal(eventoPosterior.id_incidencia, 'inc-reauth-1');
    reauthClient.disconnect();

    // 2. Socket que ignora token_expirado es desconectado forzosamente por el servidor al expirar
    const zombieToken = signTestWsToken({ sub: 'usr-zombie' }, { expiresIn: '1s' });
    const zombieClient = createSocketClient(`http://127.0.0.1:${port}`, {
        auth: { token: zombieToken },
        transports: ['websocket'],
        reconnection: false,
        extraHeaders: { origin: 'http://localhost:5173' },
    });
    const disconnectReason = await new Promise((resolve, reject) => {
        zombieClient.on('connect_error', reject);
        zombieClient.on('disconnect', (reason) => resolve(reason));
    });
    assert.equal(disconnectReason, 'io server disconnect');
});

test('TAL-10: cuota compartida en login dual (máx. 5 intentos combinados)', async (t) => {
    const auth = await startTarget({ service: 'auth-shared' });
    const app = buildGateway({
        ...unavailableServices,
        authUrl: auth.url,
        jwtSecret: TEST_WS_JWT_SECRET,
    });
    await app.listen({ port: 0, host: '127.0.0.1' });

    t.after(async () => {
        await app.close();
        auth.server.close();
    });

    const ipAtacante = '203.0.113.77';
    for (let indice = 0; indice < 3; indice += 1) {
        const respuesta = await app.inject({
            method: 'POST',
            url: '/api/v1/auth/login',
            remoteAddress: ipAtacante,
            payload: { email: 'test@uct.cl', password: 'bad' },
        });
        assert.notEqual(respuesta.statusCode, 429);
    }
    for (let indice = 0; indice < 2; indice += 1) {
        const respuesta = await app.inject({
            method: 'POST',
            url: '/api/v1/autenticacion/inicio-sesion',
            remoteAddress: ipAtacante,
            payload: { correo: 'test@uct.cl', contrasena: 'bad' },
        });
        assert.notEqual(respuesta.statusCode, 429);
    }
    const sextoIntento = await app.inject({
        method: 'POST',
        url: '/api/v1/autenticacion/inicio-sesion',
        remoteAddress: ipAtacante,
        payload: { correo: 'test@uct.cl', contrasena: 'bad' },
    });
    assert.equal(sextoIntento.statusCode, 429);
    assert.ok(sextoIntento.json().mensaje);
});

test('TAL-199 (CA-1 y CA-2): Contrato único openapi.yaml alineado 1:1 y flujo móvil extremo a extremo a través del API Gateway', async (t) => {
    const fs = require('node:fs');
    const path = require('node:path');
    const repoRoot = path.resolve(__dirname, '..');

    // CA-1: Un único openapi.yaml canónico en la raíz, sin copias obsoletas ni rutas inexistentes/descartadas
    const rootOpenApiPath = path.join(repoRoot, 'openapi.yaml');
    assert.equal(fs.existsSync(rootOpenApiPath), true);
    assert.equal(fs.existsSync(path.join(repoRoot, 'docs', 'openapi.yaml')), false);
    assert.equal(
        fs.existsSync(path.join(repoRoot, 'frontend-web', 'src', 'services', 'openapi.yaml')),
        false
    );

    const openApiContent = fs.readFileSync(rootOpenApiPath, 'utf8');
    const rutasEsperadas = [
        '/auth/login:',
        '/auth/refresh:',
        '/autenticacion/inicio-sesion:',
        '/autenticacion/renovar-token:',
        '/activos/validar-qr:',
        '/activos/codigo-qr/{codigo_qr}:',
        '/activos/redireccion-incidencia:',
        '/activos/{id_activo}/trazabilidad:',
        '/incidencias/{id_incidencia}/clasificacion:',
        '/ordenes-trabajo:',
    ];
    for (const ruta of rutasEsperadas) {
        assert.ok(openApiContent.includes(`  ${ruta}`), `openapi.yaml debe declarar ${ruta}`);
    }
    const rutasDescartadas = ['/roles:', '/edificios:', '/ubicaciones:', '/categorias:', '/estados-activo:'];
    for (const ruta of rutasDescartadas) {
        assert.equal(
            openApiContent.includes(`  ${ruta}`),
            false,
            `openapi.yaml no debe declarar la ruta ajena al MER ${ruta}`
        );
    }

    // CA-2: Enrutamiento extremo a extremo del flujo móvil completo vía API Gateway
    const authTarget = await startTarget({ service: 'ms-auth' });
    const activosTarget = await startTarget({ service: 'ms-activos' });
    const incidenciasTarget = await startTarget({ service: 'ms-incidencias' });
    const app = buildGateway({
        ...unavailableServices,
        authUrl: authTarget.url,
        activosUrl: activosTarget.url,
        incidenciasUrl: incidenciasTarget.url,
        jwtSecret: TEST_WS_JWT_SECRET,
    });
    t.after(async () => {
        await app.close();
        authTarget.server.close();
        activosTarget.server.close();
        incidenciasTarget.server.close();
    });

    const tokenMovil = signTestWsToken({
        sub: 'usr-movil-1',
        rol: 'SUPERVISOR',
        permissions: ['incidencias:crear', 'incidencias:ver', 'evidencias:subir', 'ordenes:asignar'],
    });
    const headersAuth = { authorization: `Bearer ${tokenMovil}` };

    const resLogin = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: { 'x-client-type': 'mobile' },
        remoteAddress: '198.51.100.199',
        payload: { email: 'movil@uct.cl', password: 'password123' },
    });
    assert.equal(resLogin.statusCode, 200);
    assert.equal(resLogin.json().path, '/auth/login');

    const resRefresh = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        payload: { refreshToken: 'refresh-mobile-demo' },
    });
    assert.equal(resRefresh.statusCode, 200);
    assert.equal(resRefresh.json().path, '/auth/refresh');

    const resValidarQr = await app.inject({
        method: 'GET',
        url: '/api/v1/activos/validar-qr?codigoQr=ACT-2026-0001',
        headers: headersAuth,
    });
    assert.equal(resValidarQr.statusCode, 200);
    assert.equal(resValidarQr.json().service, 'ms-activos');

    const resCodigoQr = await app.inject({
        method: 'GET',
        url: '/api/v1/activos/codigo-qr/ACT-2026-0001',
        headers: headersAuth,
    });
    assert.equal(resCodigoQr.statusCode, 200);
    assert.equal(resCodigoQr.json().path, '/api/v1/activos/codigo-qr/ACT-2026-0001');

    const resCrearInc = await app.inject({
        method: 'POST',
        url: '/api/v1/incidencias',
        headers: headersAuth,
        payload: { id_activo: 'c2834b9d-472e-4e44-8d99-52e85e282570', titulo: 'Falla móvil', descripcion: 'Detalle', prioridad: 'alta' },
    });
    assert.equal(resCrearInc.statusCode, 200);
    assert.equal(resCrearInc.json().service, 'ms-incidencias');

    const resEvidencia = await app.inject({
        method: 'POST',
        url: '/api/v1/incidencias/c2834b9d-472e-4e44-8d99-52e85e282570/evidencias',
        headers: headersAuth,
        payload: { id_tipo_evidencia: 1, url_cloudinary: 'https://res.cloudinary.com/demo/image/upload/v1/foto.jpg' },
    });
    assert.equal(resEvidencia.statusCode, 200);
    assert.equal(resEvidencia.json().service, 'ms-incidencias');

    const resConsulta = await app.inject({
        method: 'GET',
        url: '/api/v1/incidencias?prioridad=ALTA&id_activo=c2834b9d-472e-4e44-8d99-52e85e282570',
        headers: headersAuth,
    });
    assert.equal(resConsulta.statusCode, 200);
    assert.equal(resConsulta.json().service, 'ms-incidencias');

    const resOrden = await app.inject({
        method: 'POST',
        url: '/api/v1/ordenes-trabajo',
        headers: headersAuth,
        payload: { id_incidencia: 'c2834b9d-472e-4e44-8d99-52e85e282570', id_tecnico: '11111111-2222-3333-4444-555555555555' },
    });
    assert.equal(resOrden.statusCode, 200);
    assert.equal(resOrden.json().path, '/api/v1/ordenes-trabajo');
});

test('Rate Limit global aísla cuota por usuario autenticado (JWT sub), excluye preflight OPTIONS y aplica maxAge CORS', async (t) => {
    const auth = await startTarget({ service: 'ms-auth' });
    const app = buildGateway({
        ...unavailableServices,
        authUrl: auth.url,
        jwtSecret: TEST_WS_JWT_SECRET,
        globalRateLimitMax: 2,
        globalRateLimitWindowMs: 60_000,
    });
    await app.listen({ port: 0, host: '127.0.0.1' });

    t.after(async () => {
        await app.close();
        auth.server.close();
    });

    const ipCompartida = '198.51.100.50';
    const tokenAdmin = signTestWsToken({ sub: 'usuario-admin-1', rol: 'ADMINISTRADOR' });
    const tokenSupervisor = signTestWsToken({ sub: 'usuario-supervisor-2', rol: 'SUPERVISOR' });

    for (let indice = 0; indice < 4; indice += 1) {
        const preflight = await app.inject({
            method: 'OPTIONS',
            url: '/api/v1/usuarios',
            remoteAddress: ipCompartida,
            headers: {
                origin: 'http://localhost:5173',
                'access-control-request-method': 'GET',
                'access-control-request-headers': 'authorization',
            },
        });
        assert.equal(preflight.statusCode, 204);
        assert.equal(preflight.headers['access-control-max-age'], '600');
    }

    const primeraAdmin = await app.inject({
        method: 'GET',
        url: '/api/v1/usuarios',
        remoteAddress: ipCompartida,
        headers: { authorization: `Bearer ${tokenAdmin}` },
    });
    const segundaAdmin = await app.inject({
        method: 'GET',
        url: '/api/v1/usuarios',
        remoteAddress: ipCompartida,
        headers: { authorization: `Bearer ${tokenAdmin}` },
    });
    const terceraAdminBloqueada = await app.inject({
        method: 'GET',
        url: '/api/v1/usuarios',
        remoteAddress: ipCompartida,
        headers: { authorization: `Bearer ${tokenAdmin}` },
    });

    assert.equal(primeraAdmin.statusCode, 200);
    assert.equal(segundaAdmin.statusCode, 200);
    assert.equal(terceraAdminBloqueada.statusCode, 429);

    const peticionSupervisorMismaIp = await app.inject({
        method: 'GET',
        url: '/api/v1/usuarios',
        remoteAddress: ipCompartida,
        headers: { authorization: `Bearer ${tokenSupervisor}` },
    });
    assert.equal(peticionSupervisorMismaIp.statusCode, 200);

    for (let indice = 0; indice < 2; indice += 1) {
        const peticionTokenForjado = await app.inject({
            method: 'GET',
            url: '/api/v1/usuarios',
            remoteAddress: ipCompartida,
            headers: { authorization: `Bearer token-invalido-${indice}` },
        });
        assert.equal(peticionTokenForjado.statusCode, 200);
    }
    const terceraForjadaBloqueada = await app.inject({
        method: 'GET',
        url: '/api/v1/usuarios',
        remoteAddress: ipCompartida,
        headers: { authorization: 'Bearer token-invalido-tercero' },
    });
    assert.equal(terceraForjadaBloqueada.statusCode, 429);
});

test('TAL-126 (Anti-bypass fuerza bruta): las 4 rutas cruzadas de login y barra final comparten una única cuota de 5 intentos por IP y exponen Retry-After', async (t) => {
    const authTarget = await startTarget({ service: 'ms-auth' });
    const app = buildGateway({
        ...unavailableServices,
        authUrl: authTarget.url,
        trustProxy: '1',
    });

    t.after(async () => {
        await app.close();
        authTarget.server.close();
    });

    const ipAtacante = '203.0.113.77';
    const rutasLogin = [
        '/api/v1/auth/login',
        '/api/v1/auth/inicio-sesion',
        '/api/v1/autenticacion/login',
        '/api/v1/autenticacion/inicio-sesion',
        '/api/v1/auth/login/',
    ];

    for (const url of rutasLogin) {
        const res = await app.inject({
            method: 'POST',
            url,
            remoteAddress: '10.0.0.5',
            headers: {
                'x-forwarded-for': ipAtacante,
                origin: 'http://localhost:5173',
            },
            payload: { email: 'admin@uct.cl', password: 'wrong' },
        });
        assert.equal(res.statusCode, 200, `El intento permitido en ${url} debe llegar a ms-auth`);
    }

    // El 6º intento en cualquiera de las rutas cruzadas o con barra final debe responder 429
    const sextoBloqueado = await app.inject({
        method: 'POST',
        url: '/api/v1/autenticacion/login/',
        remoteAddress: '10.0.0.5',
        headers: {
            'x-forwarded-for': ipAtacante,
            origin: 'http://localhost:5173',
        },
        payload: { email: 'admin@uct.cl', password: 'wrong' },
    });

    assert.equal(sextoBloqueado.statusCode, 429);
    assert.equal(sextoBloqueado.json().codigo, 'LIMITE_TASA_EXCEDIDO');
    assert.ok(sextoBloqueado.headers['retry-after'], 'Debe incluir cabecera Retry-After');
    assert.match(
        String(sextoBloqueado.headers['access-control-expose-headers'] || ''),
        /Retry-After/i,
        'CORS debe exponer Retry-After para clientes web cross-origin',
    );
});

test('Timeout del Gateway: configura 15s por defecto, permite respuestas dentro del límite y devuelve 504 si el upstream excede el timeout', async (t) => {
    assert.equal(DEFAULT_PROXY_TIMEOUT_MS, 15_000);
    assert.equal(resolveProxyTimeoutMs(undefined), 15_000);
    assert.equal(resolveProxyTimeoutMs(''), 15_000);
    assert.equal(resolveProxyTimeoutMs(-500), 15_000);
    assert.equal(resolveProxyTimeoutMs('invalido'), 15_000);
    assert.equal(resolveProxyTimeoutMs('15000'), 15_000);
    assert.equal(resolveProxyTimeoutMs(2500), 2500);

    const defaultApp = buildGateway(unavailableServices);
    t.after(() => defaultApp.close());
    assert.equal(defaultApp.proxyTimeoutMs, 15_000);

    const activeTimers = new Set();
    const slowUpstream = await new Promise((resolve) => {
        const server = http.createServer((request, response) => {
            // undici usa fastTimers con resolución ~500-1000ms: el caso excedido espera 2500ms para probar el corte real.
            const delayMs = request.url.includes('lento-excedido') ? 2500 : 100;
            const timer = setTimeout(() => {
                activeTimers.delete(timer);
                if (!response.writableEnded) {
                    response.writeHead(200, { 'content-type': 'application/json' });
                    response.end(JSON.stringify({ ok: true, path: request.url, delayMs }));
                }
            }, delayMs);
            activeTimers.add(timer);
            request.on('close', () => {
                clearTimeout(timer);
                activeTimers.delete(timer);
            });
        });
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            resolve({ server, url: `http://127.0.0.1:${port}` });
        });
    });

    const timedApp = buildGateway({
        ...unavailableServices,
        activosUrl: slowUpstream.url,
        incidenciasUrl: slowUpstream.url,
        proxyTimeoutMs: 600,
    });

    t.after(async () => {
        for (const timer of activeTimers) {
            clearTimeout(timer);
        }
        await timedApp.close();
        slowUpstream.server.close();
    });

    assert.equal(timedApp.proxyTimeoutMs, 600);

    // 1. Respuesta lenta pero dentro del timeout configurado -> 200 OK
    const withinTimeout = await timedApp.inject({
        method: 'GET',
        url: '/api/v1/activos/lento-ok',
    });
    assert.equal(withinTimeout.statusCode, 200);
    assert.equal(withinTimeout.json().ok, true);

    // 2. Respuesta que excede el timeout configurado -> 504 Gateway Timeout antes de que responda el upstream (2500ms)
    const startNs = process.hrtime.bigint();
    const exceededTimeout = await timedApp.inject({
        method: 'GET',
        url: '/api/v1/incidencias/lento-excedido',
    });
    const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1e6;

    assert.equal(exceededTimeout.statusCode, 504);
    assert.equal(exceededTimeout.json().error, 'Gateway Timeout');
    assert.match(exceededTimeout.json().message, /600ms/);
    assert.ok(elapsedMs < 2200, `El Gateway debió abortar antes de 2500ms y tardó ${Math.round(elapsedMs)}ms`);

    // 3. El Gateway sigue disponible y un upstream caído mantiene 502 Bad Gateway
    const health = await timedApp.inject({ method: 'GET', url: '/health' });
    assert.equal(health.statusCode, 200);

    const unavailableAuth = await timedApp.inject({ method: 'GET', url: '/api/v1/usuarios' });
    assert.equal(unavailableAuth.statusCode, 502);
});

test('Seguridad Producción: KillSwitchManager rechaza clave por defecto admin-killswitch-secret en NODE_ENV=production si ADMIN_API_KEY no está definida', async (t) => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevAdminKey = process.env.ADMIN_API_KEY;
    process.env.NODE_ENV = 'production';
    delete process.env.ADMIN_API_KEY;

    const app = buildGateway({
        ...unavailableServices,
        jwtSecret: 'prod-secret-verificado-test',
    });

    t.after(async () => {
        await app.close();
        if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = prevNodeEnv;
        if (prevAdminKey === undefined) delete process.env.ADMIN_API_KEY;
        else process.env.ADMIN_API_KEY = prevAdminKey;
    });

    assert.equal(app.killSwitch.adminApiKey, '');

    const resDefaultKey = await app.inject({
        method: 'POST',
        url: '/api/v1/kill-switch',
        headers: { 'x-admin-key': 'admin-killswitch-secret' },
        payload: { activo: true },
    });
    assert.equal(resDefaultKey.statusCode, 403);
});

test('WebSocket PBAC + Puente: reauth revoca salas y actualiza join_room, y leave_room de un cliente no saca al puente de coordinadores', async (t) => {
    const http = require('node:http');
    const { Server: IoServer } = require('socket.io');
    const { io: ioClient } = require('socket.io-client');

    // Simular ms-incidencias WebSocket con tracking de salas del puente
    const upstreamHttp = http.createServer();
    const upstreamIo = new IoServer(upstreamHttp);
    const upstreamLeaveRooms = [];

    upstreamIo.on('connection', (sock) => {
        sock.join('incidencias');
        sock.join('coordinadores');
        sock.on('join_room', (data) => {
            for (const r of data?.rooms || (data?.room ? [data.room] : [])) {
                sock.join(r);
            }
        });
        sock.on('leave_room', (data) => {
            if (data?.room) {
                upstreamLeaveRooms.push(data.room);
                sock.leave(data.room);
            }
        });
    });

    await new Promise((resolve) => upstreamHttp.listen(0, '127.0.0.1', resolve));
    const upstreamPort = upstreamHttp.address().port;

    const app = buildGateway({
        ...unavailableServices,
        incidenciasUrl: `http://127.0.0.1:${upstreamPort}`,
        enableUpstreamSocket: true,
        jwtSecret: TEST_WS_JWT_SECRET,
    });

    await app.listen({ port: 0, host: '127.0.0.1' });
    const gwPort = app.server.address().port;

    let supClient = null;
    let repClient = null;
    t.after(async () => {
        supClient?.disconnect();
        repClient?.disconnect();
        await app.close();
        await new Promise((resolve) => upstreamIo.close(() => resolve()));
    });

    const tokenSupervisor = signTestWsToken({
        sub: 'sup-ws-1',
        rol: 'SUPERVISOR',
        permissions: ['incidencias:ver', 'ordenes:asignar', 'incidencias:clasificar_prioridad'],
        tokenUse: 'access',
    });
    const tokenDegradado = signTestWsToken({
        sub: 'sup-ws-1',
        rol: 'REPORTANTE',
        permissions: ['incidencias:ver'],
        tokenUse: 'access',
    });
    const tokenReportante = signTestWsToken({
        sub: 'rep-ws-2',
        rol: 'REPORTANTE',
        permissions: ['incidencias:ver'],
        tokenUse: 'access',
    });

    const connectClient = (token) =>
        new Promise((resolve, reject) => {
            const c = ioClient(`http://127.0.0.1:${gwPort}`, {
                transports: ['websocket'],
                auth: { token },
                reconnection: false,
            });
            c.once('connect', () => resolve(c));
            c.once('connect_error', reject);
        });

    supClient = await connectClient(tokenSupervisor);
    repClient = await connectClient(tokenReportante);

    // Esperar a que el puente haya conectado a ms-incidencias
    await new Promise((resolve) => setTimeout(resolve, 120));

    // 1. Reportante llama leave_room('coordinadores') (como NotificacionesDropdown):
    //    el puente NO debe salir de 'coordinadores' en ms-incidencias
    await new Promise((resolve) => repClient.emit('leave_room', { room: 'coordinadores' }, resolve));
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.ok(
        !upstreamLeaveRooms.includes('coordinadores'),
        'El puente del API Gateway nunca debe abandonar coordinadores por un leave_room de un cliente'
    );

    // 2. Cambios consecutivos de prioridad (alta -> critica) en <1s llegan ambos sin ser descartados
    const recibidosPrioridad = [];
    supClient.on('incidencia_actualizada', (p) => recibidosPrioridad.push(p));

    upstreamIo.to('coordinadores').emit('incidencia_actualizada', {
        id_incidencia: 'inc-bridge-1',
        accion: 'CAMBIO_PRIORIDAD',
        cambio_prioridad: true,
        prioridad: 'alta',
        nuevo_estado: 'Reportada',
    });
    upstreamIo.to('coordinadores').emit('incidencia_actualizada', {
        id_incidencia: 'inc-bridge-1',
        accion: 'CAMBIO_PRIORIDAD',
        cambio_prioridad: true,
        prioridad: 'critica',
        nuevo_estado: 'Reportada',
    });

    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.deepEqual(
        recibidosPrioridad.map((e) => e.prioridad),
        ['alta', 'critica']
    );

    // 3. reauth degradado de SUPERVISOR -> REPORTANTE expulsa de coordinadores y actualiza join_room
    const reauthAck = await new Promise((resolve) =>
        supClient.emit('reauth', { token: tokenDegradado }, resolve)
    );
    assert.equal(reauthAck.ok, true);

    const serverSupSocket = app.io.sockets.sockets.get(supClient.id);
    assert.ok(!serverSupSocket.rooms.has('coordinadores'), 'Debe expulsar al socket de coordinadores tras reauth');
    assert.ok(!serverSupSocket.rooms.has('rol_SUPERVISOR'), 'Debe expulsar al socket de rol_SUPERVISOR tras reauth');
    assert.ok(serverSupSocket.rooms.has('rol_REPORTANTE'), 'Debe unir al socket a rol_REPORTANTE tras reauth');

    const joinTrasDegradar = await new Promise((resolve) =>
        supClient.emit('join_room', { room: 'coordinadores' }, resolve)
    );
    assert.deepEqual(joinTrasDegradar.rooms, []);
    assert.deepEqual(joinTrasDegradar.denied, ['coordinadores']);
});

test('CORS HTTP estricto: permite orígenes en whitelist, bloquea orígenes no autorizados y prohíbe wildcard en producción', async (t) => {
    const app = buildGateway({
        ...unavailableServices,
        corsOrigins: ['https://inframanager.inf.uct.cl/', 'capacitor://localhost'],
    });
    t.after(async () => {
        await app.close();
    });

    // 1. Origen autorizado (con normalización de barra final) recibe ACAO + ACAC
    const resPermitido = await app.inject({
        method: 'GET',
        url: '/health',
        headers: { origin: 'https://inframanager.inf.uct.cl' },
    });
    assert.equal(resPermitido.statusCode, 200);
    assert.equal(resPermitido.headers['access-control-allow-origin'], 'https://inframanager.inf.uct.cl');
    assert.equal(resPermitido.headers['access-control-allow-credentials'], 'true');

    // 2. Origen móvil Capacitor autorizado en preflight OPTIONS
    const resCapOptions = await app.inject({
        method: 'OPTIONS',
        url: '/api/v1/activos',
        headers: {
            origin: 'capacitor://localhost',
            'access-control-request-method': 'GET',
        },
    });
    assert.equal(resCapOptions.headers['access-control-allow-origin'], 'capacitor://localhost');
    assert.equal(resCapOptions.headers['access-control-allow-credentials'], 'true');

    // 3. Origen malicioso NO recibe Access-Control-Allow-Origin ni credentials en GET ni OPTIONS
    const resMaliciosoGet = await app.inject({
        method: 'GET',
        url: '/health',
        headers: { origin: 'https://atacante.evil.com' },
    });
    assert.equal(resMaliciosoGet.headers['access-control-allow-origin'], undefined);
    assert.equal(resMaliciosoGet.headers['access-control-allow-credentials'], undefined);

    const resMaliciosoOpt = await app.inject({
        method: 'OPTIONS',
        url: '/api/v1/activos',
        headers: {
            origin: 'https://atacante.evil.com',
            'access-control-request-method': 'GET',
        },
    });
    assert.equal(resMaliciosoOpt.headers['access-control-allow-origin'], undefined);
    assert.equal(resMaliciosoOpt.headers['access-control-allow-credentials'], undefined);

    // 4. Peticiones sin Origin (app móvil nativa / curl / healthcheck) funcionan sin problema
    const resSinOrigin = await app.inject({
        method: 'GET',
        url: '/health',
    });
    assert.equal(resSinOrigin.statusCode, 200);

    // 5. En NODE_ENV=production el wildcard '*' no se refleja con credentials: true
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    const appProdWildcard = buildGateway({
        ...unavailableServices,
        jwtSecret: 'prod-secret-cors-test',
        corsOrigins: ['*'],
    });
    t.after(async () => {
        process.env.NODE_ENV = prevNodeEnv;
        await appProdWildcard.close();
    });

    const resProdWildcard = await appProdWildcard.inject({
        method: 'GET',
        url: '/health',
        headers: { origin: 'https://atacante.evil.com' },
    });
    assert.equal(resProdWildcard.headers['access-control-allow-origin'], undefined);
    assert.equal(resProdWildcard.headers['access-control-allow-credentials'], undefined);
});

test('TAL-209: Gateway arranca sin colgarse y opera en fallback local cuando Redis está caído o inalcanzable', async (t) => {
    const app = buildGateway({
        ...unavailableServices,
        redisEnabled: true,
        redisUrl: 'redis://127.0.0.1:6399',
    });
    t.after(async () => {
        await app.close();
    });

    const inicio = Date.now();
    const state = await app.initRedisAdapter({
        enabled: true,
        redisUrl: 'redis://127.0.0.1:6399',
        connectTimeoutMs: 400,
        maxInitialRetries: 1,
        enableBackgroundReconnect: false,
    });
    const transcurridoMs = Date.now() - inicio;

    assert.equal(state.mode, 'local-fallback');
    assert.equal(state.isRedisConnected, false);
    assert.ok(transcurridoMs < 2000, `El fallback de Redis debe resolverse rápido, tardó ${transcurridoMs}ms`);

    const health = await app.inject({ method: 'GET', url: '/health' });
    assert.equal(health.statusCode, 200);
});

test('TAL-130: Logging estructurado JSON rota archivos diarios y purga logs vencidos por retención', async (t) => {
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const { createDailyJsonLogStream } = require('./daily-logger');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tal130-gw-logs-'));
    t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

    // Archivo vencido (más antiguo que 7 días)
    const oldLog = path.join(tmpDir, 'gateway-2026-10-01.log');
    fs.writeFileSync(oldLog, '{"msg":"antiguo"}\n', 'utf8');

    let fakeNow = new Date(2026, 10, 29, 23, 59, 0);
    const stream = createDailyJsonLogStream({
        prefix: 'gateway',
        logDir: tmpDir,
        retentionDays: 7,
        stdout: false,
        fileEnabled: true,
        now: () => fakeNow,
    });

    stream.write('{"level":30,"msg":"dia-1"}\n');
    fakeNow = new Date(2026, 10, 30, 0, 1, 0);
    stream.write('{"level":30,"msg":"dia-2"}\n');
    await stream.close();

    assert.equal(fs.existsSync(oldLog), false, 'Debe eliminar logs vencidos fuera de la ventana de retención');
    const logDay1 = path.join(tmpDir, 'gateway-2026-11-29.log');
    const logDay2 = path.join(tmpDir, 'gateway-2026-11-30.log');
    assert.equal(fs.existsSync(logDay1), true);
    assert.equal(fs.existsSync(logDay2), true);
    assert.match(fs.readFileSync(logDay1, 'utf8'), /"msg":"dia-1"/);
    assert.match(fs.readFileSync(logDay2, 'utf8'), /"msg":"dia-2"/);
});
