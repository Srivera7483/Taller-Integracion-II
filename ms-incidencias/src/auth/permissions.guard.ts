import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  ANY_PERMISSIONS_KEY,
  AUTHENTICATED_ONLY_KEY,
  PERMISSIONS_KEY,
} from './permissions.decorator';
import { IS_PUBLIC_KEY } from './public.decorator';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) { }

  canActivate(context: ExecutionContext): boolean {
    const objetivosMetadata = [context.getHandler(), context.getClass()].filter(
      Boolean,
    );
    const isPublic =
      objetivosMetadata.length > 0
        ? this.reflector.getAllAndOverride<boolean>(
            IS_PUBLIC_KEY,
            objetivosMetadata,
          )
        : false;
    if (isPublic === true) {
      return true;
    }

    const isAuthenticatedOnly =
      objetivosMetadata.length > 0
        ? this.reflector.getAllAndOverride<boolean>(
            AUTHENTICATED_ONLY_KEY,
            objetivosMetadata,
          )
        : false;
    if (isAuthenticatedOnly === true) {
      return true;
    }

    const requiredPermissions = this.reflector.getAllAndOverride<string[]>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );
    const anyPermissions =
      objetivosMetadata.length > 0
        ? this.reflector.getAllAndOverride<string[]>(
            ANY_PERMISSIONS_KEY,
            objetivosMetadata,
          )
        : undefined;

    if (!requiredPermissions?.length && !anyPermissions?.length) {
      throw new ForbiddenException(
        'Acceso denegado: la ruta no declara política de autorización PBAC explícita',
      );
    }

    const request = context.switchToHttp().getRequest();
    const grantedPermissions: string[] = Array.isArray(request.user?.permissions)
      ? request.user.permissions
      : [];

    if (
      requiredPermissions?.length &&
      !requiredPermissions.every((permission) =>
        grantedPermissions.includes(permission),
      )
    ) {
      throw new ForbiddenException(
        'Acceso denegado: permiso insuficiente para ejecutar esta accion',
      );
    }

    if (
      anyPermissions?.length &&
      !anyPermissions.some((permission) =>
        grantedPermissions.includes(permission),
      )
    ) {
      throw new ForbiddenException(
        'Acceso denegado: permiso insuficiente para ejecutar esta accion',
      );
    }

    return true;
  }
}
