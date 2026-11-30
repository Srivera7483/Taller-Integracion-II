import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';
import {
  AUTHENTICATED_ONLY_KEY,
  IS_PUBLIC_KEY,
  PERMISSIONS_KEY,
} from './permissions.decorator';
import { PermissionsGuard } from './permissions.guard';

describe('PermissionsGuard de activos', () => {
  let reflector: jest.Mocked<Pick<Reflector, 'getAllAndOverride'>>;
  let jwtService: jest.Mocked<Pick<JwtService, 'verify'>>;
  let guard: PermissionsGuard;

  const contextFor = (authHeader?: string): ExecutionContext =>
    ({
      getHandler: jest.fn(),
      getClass: jest.fn(),
      switchToHttp: () => ({
        getRequest: () => ({
          headers: authHeader ? { authorization: authHeader } : {},
        }),
      }),
    }) as unknown as ExecutionContext;

  beforeEach(() => {
    reflector = {
      getAllAndOverride: jest.fn().mockImplementation((metadataKey: unknown) => {
        if (metadataKey === IS_PUBLIC_KEY) return false;
        if (metadataKey === PERMISSIONS_KEY) return ['activos:gestionar'];
        return undefined;
      }),
    };
    jwtService = { verify: jest.fn().mockReturnValue({ permissions: ['activos:gestionar'] }) };
    guard = new PermissionsGuard(
      reflector as unknown as Reflector,
      jwtService as unknown as JwtService,
    );
  });

  it('permite gestionar activos con el permiso asignado', () => {
    expect(guard.canActivate(contextFor('Bearer token'))).toBe(true);
  });

  it('rechaza con 403 cuando el JWT no contiene el permiso', () => {
    jwtService.verify.mockReturnValue({ permissions: ['incidencias:ver'] });
    expect(() => guard.canActivate(contextFor('Bearer token'))).toThrow(ForbiddenException);
  });

  it.each([
    ['activos:gestionar'],
    ['estadisticas:ver'],
    ['mantenimientos:crear'],
  ])('autoriza el permiso %s', (permission) => {
    reflector.getAllAndOverride.mockImplementation((key: unknown) =>
      key === PERMISSIONS_KEY ? [permission] : false,
    );
    jwtService.verify.mockReturnValue({ permissions: [permission] });
    expect(guard.canActivate(contextFor('Bearer token'))).toBe(true);
  });

  it('rechaza un token invalido con 401', () => {
    jwtService.verify.mockImplementation(() => {
      throw new Error('invalid token');
    });
    expect(() => guard.canActivate(contextFor('Bearer token'))).toThrow(UnauthorizedException);
  });

  it('exige JWT valido (401) y rechaza (403 fail-closed) rutas sin política PBAC ni @AuthenticatedOnly', () => {
    reflector.getAllAndOverride.mockImplementation((key: unknown) =>
      key === PERMISSIONS_KEY ? undefined : false,
    );
    expect(() => guard.canActivate(contextFor())).toThrow(UnauthorizedException);

    jwtService.verify.mockReturnValue({ sub: 'user-1', permissions: [] });
    expect(() => guard.canActivate(contextFor('Bearer valid_token'))).toThrow(ForbiddenException);

    reflector.getAllAndOverride.mockImplementation((key: unknown) =>
      key === AUTHENTICATED_ONLY_KEY ? true : false,
    );
    expect(guard.canActivate(contextFor('Bearer valid_token'))).toBe(true);
  });

  it('permite acceso sin token cuando el endpoint esta decorado con @Public()', () => {
    reflector.getAllAndOverride.mockImplementation((key: unknown) =>
      key === IS_PUBLIC_KEY ? true : undefined,
    );
    expect(guard.canActivate(contextFor())).toBe(true);
  });

  it('rechaza con 401 refresh tokens o tokenUse distinto de access', () => {
    reflector.getAllAndOverride.mockImplementation((key: unknown) =>
      key === AUTHENTICATED_ONLY_KEY ? true : false,
    );

    jwtService.verify.mockReturnValue({ sub: 'user-1', tokenUse: 'refresh', permissions: [] });
    expect(() => guard.canActivate(contextFor('Bearer refresh_token'))).toThrow(UnauthorizedException);

    jwtService.verify.mockReturnValue({ sub: 'user-1', tokenUse: 'other', permissions: [] });
    expect(() => guard.canActivate(contextFor('Bearer other_token'))).toThrow(UnauthorizedException);

    jwtService.verify.mockReturnValue({ sub: 'user-1', tokenUse: 'access', permissions: [] });
    expect(guard.canActivate(contextFor('Bearer access_token'))).toBe(true);
  });
});
