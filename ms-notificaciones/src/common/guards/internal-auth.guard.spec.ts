import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { InternalAuthGuard } from './internal-auth.guard';

function signHs256(payload: Record<string, unknown>, secret: string): string {
  const header = Buffer.from(
    JSON.stringify({ alg: 'HS256', typ: 'JWT' }),
  ).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', secret)
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${sig}`;
}

function makeHttpContext(headers: Record<string, string> = {}): ExecutionContext {
  return {
    getType: () => 'http',
    switchToHttp: () => ({
      getRequest: () => ({ headers }),
    }),
  } as unknown as ExecutionContext;
}

describe('InternalAuthGuard (protección de dominio individual ms-notificaciones)', () => {
  const prevEnv = {
    NODE_ENV: process.env.NODE_ENV,
    INTERNAL_API_KEY: process.env.INTERNAL_API_KEY,
    JWT_SECRET: process.env.JWT_SECRET,
  };

  afterEach(() => {
    if (prevEnv.NODE_ENV !== undefined) process.env.NODE_ENV = prevEnv.NODE_ENV;
    else delete process.env.NODE_ENV;
    if (prevEnv.INTERNAL_API_KEY !== undefined)
      process.env.INTERNAL_API_KEY = prevEnv.INTERNAL_API_KEY;
    else delete process.env.INTERNAL_API_KEY;
    if (prevEnv.JWT_SECRET !== undefined) process.env.JWT_SECRET = prevEnv.JWT_SECRET;
    else delete process.env.JWT_SECRET;
  });

  it('rechaza con 401 en producción cuando faltan credenciales o secretos configurados (fail-closed)', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.INTERNAL_API_KEY;
    delete process.env.JWT_SECRET;

    const guard = new InternalAuthGuard();
    expect(() => guard.canActivate(makeHttpContext())).toThrow(UnauthorizedException);
  });

  it('autoriza con X-Internal-Api-Key válida y rechaza clave incorrecta', () => {
    process.env.NODE_ENV = 'production';
    process.env.INTERNAL_API_KEY = 'super-internal-key-2026';
    delete process.env.JWT_SECRET;

    const guard = new InternalAuthGuard();
    expect(
      guard.canActivate(makeHttpContext({ 'x-internal-api-key': 'super-internal-key-2026' })),
    ).toBe(true);
    expect(() =>
      guard.canActivate(makeHttpContext({ 'x-internal-api-key': 'clave-falsa' })),
    ).toThrow(UnauthorizedException);
  });

  it('autoriza con JWT HS256 access válido y rechaza refresh o expirado', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.INTERNAL_API_KEY;
    process.env.JWT_SECRET = 'jwt-secret-notif-test';

    const guard = new InternalAuthGuard();
    const now = Math.floor(Date.now() / 1000);

    const validToken = signHs256(
      { sub: 'u-1', tokenUse: 'access', exp: now + 300 },
      'jwt-secret-notif-test',
    );
    const refreshToken = signHs256(
      { sub: 'u-1', tokenUse: 'refresh', exp: now + 300 },
      'jwt-secret-notif-test',
    );
    const expiredToken = signHs256(
      { sub: 'u-1', tokenUse: 'access', exp: now - 10 },
      'jwt-secret-notif-test',
    );

    expect(
      guard.canActivate(makeHttpContext({ authorization: `Bearer ${validToken}` })),
    ).toBe(true);
    expect(() =>
      guard.canActivate(makeHttpContext({ authorization: `Bearer ${refreshToken}` })),
    ).toThrow(UnauthorizedException);
    expect(() =>
      guard.canActivate(makeHttpContext({ authorization: `Bearer ${expiredToken}` })),
    ).toThrow(UnauthorizedException);
  });

  it('permite mensajes RPC/RabbitMQ no HTTP sin exigir cabeceras HTTP', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.INTERNAL_API_KEY;
    delete process.env.JWT_SECRET;

    const guard = new InternalAuthGuard();
    const rpcCtx = { getType: () => 'rpc' } as unknown as ExecutionContext;
    expect(guard.canActivate(rpcCtx)).toBe(true);
  });
});
