import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  AUTHENTICATED_ONLY_KEY,
  PERMISSIONS_KEY,
} from './permissions.decorator.js';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isAuthenticatedOnly = this.reflector.getAllAndOverride<boolean>(
      AUTHENTICATED_ONLY_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (isAuthenticatedOnly === true) {
      return true;
    }

    const requiredPermissions = this.reflector.getAllAndOverride<string[]>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredPermissions || requiredPermissions.length === 0) {
      throw new ForbiddenException(
        'Acceso denegado: la ruta no declara política de autorización PBAC explícita',
      );
    }

    const request = context.switchToHttp().getRequest();
    const grantedPermissions = request.user?.permissions ?? [];

    const allowed = requiredPermissions.every((permission) =>
      grantedPermissions.includes(permission),
    );

    if (!allowed) {
      throw new ForbiddenException(
        'Acceso denegado: permiso insuficiente para ejecutar esta accion',
      );
    }

    return true;
  }
}
