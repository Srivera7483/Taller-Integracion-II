import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { WsException } from '@nestjs/websockets';
import type { Request } from 'express';
import { JwtUser } from './auth.types';
import { IS_PUBLIC_KEY } from './public.decorator';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    @Optional() private readonly reflector?: Reflector,
  ) {}

  private extractWsToken(client: any): string | null {
    const handshake = client?.handshake || {};
    if (typeof handshake.auth?.token === 'string' && handshake.auth.token.trim()) {
      const raw = handshake.auth.token.trim();
      return /^Bearer\s+/i.test(raw) ? raw.replace(/^Bearer\s+/i, '').trim() : raw;
    }
    const authHeader = handshake.headers?.authorization;
    if (typeof authHeader === 'string' && /^Bearer\s+/i.test(authHeader)) {
      const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
      if (bearer) return bearer;
    }
    const queryToken = Array.isArray(handshake.query?.token)
      ? handshake.query.token[0]
      : handshake.query?.token;
    if (typeof queryToken === 'string' && queryToken.trim()) {
      return queryToken.trim();
    }
    return null;
  }

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector?.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    // Algunos mocks unitarios HTTP no implementan getType(), por lo que se valida antes de invocarlo.
    const tipoContexto =
      typeof context.getType === 'function' ? context.getType() : 'http';

    if (tipoContexto === 'ws') {
      const client = context.switchToWs().getClient<any>();
      if (client?.data?.user?.sub && client?.data?.user?.rol) {
        return true;
      }

      const wsToken = this.extractWsToken(client);
      if (!wsToken) {
        throw new WsException({ code: 4401, message: 'Token de acceso requerido en WebSocket' });
      }

      try {
        const payload = this.jwtService.verify(wsToken);
        if (payload?.tokenUse !== 'access') {
          throw new Error('Se requiere un access token');
        }
        const identificador = payload.sub || payload.userId;
        const rol = payload.rol || payload.role;
        if (typeof identificador !== 'string' || !identificador || typeof rol !== 'string' || !rol) {
          throw new Error('JWT claims incompletos');
        }
        client.data = client.data || {};
        client.data.user = {
          sub: identificador,
          rol,
          userId: identificador,
          role: rol,
          ...(typeof payload.email === 'string' ? { email: payload.email } : {}),
          permissions: Array.isArray(payload.permissions) ? payload.permissions : [],
          hasExplicitPermissions: Array.isArray(payload.permissions),
        };
        return true;
      } catch {
        throw new WsException({ code: 4401, message: 'Token inválido o expirado en WebSocket' });
      }
    }

    const request = context.switchToHttp().getRequest<Request & { user?: JwtUser }>();
    const token = request?.headers?.authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];

    if (!token) {
      throw new UnauthorizedException('Token de acceso requerido');
    }

    try {
      const payload = this.jwtService.verify(token);
      if (payload?.tokenUse && payload.tokenUse !== 'access') {
        throw new Error('Se requiere un access token');
      }

      const id = payload.sub || payload.userId;
      const rol = payload.rol || payload.role;

      if (typeof id !== 'string' || !id || typeof rol !== 'string' || !rol) {
        throw new Error('JWT claims incompletos o inválidos');
      }

      request.user = {
        sub: id,
        rol: rol,
        userId: id,
        role: rol,
        ...(typeof payload.email === 'string' ? { email: payload.email } : {}),
        permissions: Array.isArray(payload.permissions) ? payload.permissions : [],
      };

      return true;
    } catch {
      throw new UnauthorizedException('Token inválido o expirado');
    }
  }
}
