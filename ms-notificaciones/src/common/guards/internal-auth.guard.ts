import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';

function safeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

function verifyHs256AccessJwt(token: string, secret: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 3) {
    return false;
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  if (!headerB64 || !payloadB64 || !signatureB64) {
    return false;
  }

  try {
    const header = JSON.parse(
      Buffer.from(headerB64, 'base64url').toString('utf8'),
    );
    if (header?.alg !== 'HS256') {
      return false;
    }

    const expectedSig = createHmac('sha256', secret)
      .update(`${headerB64}.${payloadB64}`)
      .digest('base64url');
    if (!safeEquals(signatureB64, expectedSig)) {
      return false;
    }

    const payload = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8'),
    );
    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload?.exp === 'number' && payload.exp <= nowSec) {
      return false;
    }
    if (typeof payload?.nbf === 'number' && payload.nbf > nowSec) {
      return false;
    }
    if (payload?.tokenUse && payload.tokenUse !== 'access') {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

/**
 * Protege los endpoints HTTP de ms-notificaciones cuando el servicio se despliega
 * con dominio individual (p. ej. Ingress en Kubero), evitando que opere como relay
 * SMTP o inyector RabbitMQ abierto sin autenticación.
 *
 * Acepta:
 * 1. Cabecera `X-Internal-Api-Key` / `X-Api-Key` coincidente con `INTERNAL_API_KEY`.
 * 2. Cabecera `Authorization: Bearer <access_token>` HS256 válido firmado con `JWT_SECRET`.
 *
 * En `NODE_ENV=production` falla cerrado (401) incluso si no se configuró ninguna clave.
 */
@Injectable()
export class InternalAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (
      typeof context.getType === 'function' &&
      context.getType() !== 'http'
    ) {
      return true;
    }

    const internalApiKey = (process.env.INTERNAL_API_KEY || '').trim();
    const jwtSecret = (process.env.JWT_SECRET || '').trim();
    const isProduction = process.env.NODE_ENV === 'production';

    if (!internalApiKey && !jwtSecret) {
      if (isProduction) {
        throw new UnauthorizedException(
          'Acceso denegado: ms-notificaciones requiere INTERNAL_API_KEY o JWT_SECRET en producción.',
        );
      }
      return true;
    }

    const req = context.switchToHttp().getRequest();
    const headers = req?.headers || {};

    if (internalApiKey) {
      const providedKey = String(
        headers['x-internal-api-key'] || headers['x-api-key'] || '',
      ).trim();
      if (providedKey && safeEquals(providedKey, internalApiKey)) {
        return true;
      }
    }

    if (jwtSecret) {
      const authHeader = String(headers.authorization || '');
      const match = authHeader.match(/^Bearer\s+(\S+)$/i);
      if (match && verifyHs256AccessJwt(match[1], jwtSecret)) {
        return true;
      }
    }

    throw new UnauthorizedException(
      'Acceso denegado: se requiere autenticación interna o token JWT de acceso válido.',
    );
  }
}
