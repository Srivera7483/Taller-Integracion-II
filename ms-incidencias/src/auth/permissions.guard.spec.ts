import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  ANY_PERMISSIONS_KEY,
  AUTHENTICATED_ONLY_KEY,
  PERMISSIONS_KEY,
} from './permissions.decorator';
import { IS_PUBLIC_KEY } from './public.decorator';
import { PermissionsGuard } from './permissions.guard';

describe('PermissionsGuard', () => {
  const requiredPermissions = ['incidencias:resolver'];
  let reflector: jest.Mocked<Pick<Reflector, 'getAllAndOverride'>>;
  let guard: PermissionsGuard;

  const contextFor = (permissions?: string[]): ExecutionContext =>
    ({
      getHandler: jest.fn().mockReturnValue(() => undefined),
      getClass: jest.fn().mockReturnValue(class {}),
      switchToHttp: () => ({
        getRequest: () => ({ user: { permissions: permissions ?? [] } }),
      }),
    }) as unknown as ExecutionContext;

  beforeEach(() => {
    reflector = {
      getAllAndOverride: jest.fn().mockImplementation((key: unknown) => {
        if (key === PERMISSIONS_KEY) return requiredPermissions;
        return undefined;
      }),
    };
    guard = new PermissionsGuard(reflector as unknown as Reflector);
  });

  it('permite ejecutar una accion cuando el permiso esta asignado', () => {
    expect(guard.canActivate(contextFor(['incidencias:resolver']))).toBe(true);
  });

  it('rechaza con 403 cuando falta el permiso requerido', () => {
    expect(() => guard.canActivate(contextFor(['incidencias:ver']))).toThrow(
      ForbiddenException,
    );
  });

  it('rechaza con 403 (fail-closed) una ruta sin política PBAC ni @AuthenticatedOnly/@Public', () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);
    expect(() => guard.canActivate(contextFor([]))).toThrow(ForbiddenException);
  });

  it('permite una ruta explícitamente decorada con @AuthenticatedOnly() o @Public()', () => {
    reflector.getAllAndOverride.mockImplementation((key: unknown) =>
      key === AUTHENTICATED_ONLY_KEY ? true : undefined,
    );
    expect(guard.canActivate(contextFor([]))).toBe(true);

    reflector.getAllAndOverride.mockImplementation((key: unknown) =>
      key === IS_PUBLIC_KEY ? true : undefined,
    );
    expect(guard.canActivate(contextFor([]))).toBe(true);
  });

  it.each([
    ['incidencias:crear', ['incidencias:crear']],
    ['incidencias:resolver', ['incidencias:resolver']],
    ['ordenes:asignar', ['ordenes:asignar']],
    ['ordenes:diagnosticar', ['ordenes:diagnosticar']],
    ['evidencias:subir', ['evidencias:subir']],
  ])('autoriza el permiso granular %s', (requiredPermission, grantedPermissions) => {
    reflector.getAllAndOverride.mockImplementation((key: unknown) => {
      if (key === PERMISSIONS_KEY) return [requiredPermission];
      if (key === ANY_PERMISSIONS_KEY) return undefined;
      return undefined;
    });
    expect(guard.canActivate(contextFor(grantedPermissions))).toBe(true);
  });
});
