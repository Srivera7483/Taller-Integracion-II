import {
  Body,
  Controller,
  Delete,
  Headers,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch, 
  Post,
  Res,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthService } from './auth.service.js';
import { LoginDto } from './dto/login.dto.js';
import { UpdateRoleDto } from './dto/update-role.dto.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { RegisterDto } from './dto/register.dto.js';
import { PermissionsGuard } from './permissions.guard.js';
import {
  AuthenticatedOnly,
  RequirePermissions,
} from './permissions.decorator.js';

interface CookieResponse {
  header(name: string, value: string): unknown;
}

function getCookieValue(cookieHeader: string | undefined, name: string) {
  if (!cookieHeader) {
    return undefined;
  }

  for (const cookie of cookieHeader.split(';')) {
    const separator = cookie.indexOf('=');

    if (separator >= 0 && cookie.slice(0, separator).trim() === name) {
      return cookie.slice(separator + 1).trim();
    }
  }

  return undefined;
}

@Controller(['auth', 'autenticacion'])
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post(['login', 'inicio-sesion'])
  @HttpCode(HttpStatus.OK)
  @UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
  async login(
    @Body() loginDto: LoginDto,
    @Res({ passthrough: true }) response: any,
    @Headers('x-client-type') clientType?: string,
  ): Promise<any> {
    const result = await this.authService.login(loginDto);
    const secureAttribute = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    const cookieValue = `refresh_token=${result.refreshToken}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800${secureAttribute}`;

    if (response.raw?.setHeader) {
      response.raw.setHeader('Set-Cookie', cookieValue);
    } else {
      response.header('Set-Cookie', cookieValue);
    }

    if (typeof clientType === 'string' && clientType.trim().toLowerCase() === 'mobile') {
      return result;
    }

    const { refreshToken: _refreshToken, ...loginResponse } = result;
    return loginResponse;
  }

  @Post(['refresh', 'renovar-token'])
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Headers('cookie') cookieHeader?: string,
    @Body() body?: { refreshToken?: string },
  ) {
    // Prioriza la cookie HttpOnly, con fallback al body para retrocompatibilidad
    const refreshToken = getCookieValue(cookieHeader, 'refresh_token') || body?.refreshToken;

    if (!refreshToken) {
      throw new UnauthorizedException('Refresh token requerido');
    }

    return this.authService.refresh(refreshToken);
  }

  @Post(['logout', 'cerrar-sesion'])
  @HttpCode(HttpStatus.OK)
  async logout(@Res({ passthrough: true }) response: any): Promise<any> {
    const secureAttribute = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    const clearCookies = [
      `refresh_token=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secureAttribute}`,
      `refresh_token=; HttpOnly; SameSite=Strict; Path=/api/v1; Max-Age=0${secureAttribute}`,
      `refresh_token=; HttpOnly; SameSite=Strict; Path=/api/v1/auth; Max-Age=0${secureAttribute}`,
    ];

    if (response.raw?.setHeader) {
      response.raw.setHeader('Set-Cookie', clearCookies);
    } else {
      response.header('Set-Cookie', clearCookies[0]);
    }

    return { message: 'Sesión cerrada exitosamente' };
  }

  @Get(['me', 'usuario-actual'])
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @AuthenticatedOnly()
  async getAuthenticatedUser(@Req() request: Request & { user: any }) {
    const userId = request.user.sub || request.user.userId;
    return await this.authService.getAuthenticatedUser(userId);
  }

  @Patch('usuarios/:id/rol')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermissions('usuarios:gestionar')
  @UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
  async updateUserRole(
    @Param('id') id: string,
    @Body() updateRoleDto: UpdateRoleDto,
    @Req() request?: Request & { user?: any },
  ) {
    const requesterId = request?.user?.sub || request?.user?.userId;
    return requesterId
      ? await this.authService.updateUserRole(id, updateRoleDto, requesterId)
      : await this.authService.updateUserRole(id, updateRoleDto);
  }

  @Patch('usuarios/:id/reactivar')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermissions('usuarios:gestionar')
  async reactivateUser(@Param('id') id: string) {
    return await this.authService.reactivateUser(id);
  }

  @Delete('usuarios/:id')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermissions('usuarios:gestionar')
  async deleteUser(
    @Param('id') id: string,
    @Req() request?: Request & { user?: any },
  ) {
    const requesterId = request?.user?.sub || request?.user?.userId;
    return await this.authService.deleteUser(id, requesterId);
  }

  @Get('usuarios/resumen')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @AuthenticatedOnly()
  async listUsersSummary(@Query('ids') idsParam?: string) {
    const ids =
      typeof idsParam === 'string' && idsParam.trim()
        ? idsParam
            .split(',')
            .map((v) => v.trim())
            .filter(Boolean)
        : undefined;
    return await this.authService.listUsersSummary(ids);
  }

  @Get('usuarios')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermissions('usuarios:ver')
  async listUsers(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('rol') rol?: string | string[],
    @Query('role') role?: string | string[],
    @Query('estado') estado?: string,
  ) {
    const pageNum = Math.max(1, parseInt(page || '1', 10) || 1);
    const limitNum = Math.max(1, Math.min(50, parseInt(limit || '15', 10) || 15));
    const rolParam =
      (Array.isArray(rol) ? rol[0] : rol) ??
      (Array.isArray(role) ? role[0] : role);
    return await this.authService.listUsers(pageNum, limitNum, rolParam, estado);
  }

  @Post(['register', 'registro'])
  @HttpCode(HttpStatus.CREATED)
  @UsePipes(new ValidationPipe({ whitelist: true }))
  async register(@Body() body: RegisterDto) {
    return await this.authService.register(body);
  }

}
