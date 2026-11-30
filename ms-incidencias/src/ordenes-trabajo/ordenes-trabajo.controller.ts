import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import {
  RequireAnyPermission,
  RequirePermissions,
} from '../auth/permissions.decorator';
import type { JwtUser } from '../auth/auth.types';

import { AsignarOrdenDto } from './dto/asignar-orden.dto';
import { FiltrarOrdenesDto } from './dto/filtrar-ordenes.dto';
import { ActualizarDiagnosticoDto } from '../incidencias/dto/actualizar-diagnostico.dto';
import { OrdenesTrabajoService } from './ordenes-trabajo.service';

@Controller('ordenes-trabajo')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class OrdenesTrabajoController {
  constructor(private readonly ordenesService: OrdenesTrabajoService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('ordenes:asignar')
  async crearOrdenCanonica(
    @Body() body: AsignarOrdenDto,
    @CurrentUser() user: JwtUser,
    @Headers('authorization') authHeader?: string,
  ) {
    const idUsuario = user.sub || user.userId;
    if (!idUsuario) throw new UnauthorizedException('Usuario autenticado inválido');
    return this.ordenesService.asignarOrden(body, idUsuario, authHeader);
  }

  @Post('asignar')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('ordenes:asignar')
  async asignarOrden(
    @Body() body: AsignarOrdenDto,
    @CurrentUser() user: JwtUser,
    @Headers('authorization') authHeader?: string,
  ) {
    const idUsuario = user.sub || user.userId;
    if (!idUsuario) throw new UnauthorizedException('Usuario autenticado inválido');
    return this.ordenesService.asignarOrden(body, idUsuario, authHeader);
  }

  @Post('diagnostico')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('ordenes:diagnosticar')
  async registrarDiagnostico(
    @Body() body: AsignarOrdenDto,
    @CurrentUser() user: JwtUser,
  ) {
    const idUsuario = user.sub || user.userId;
    const rolUsuario = user.rol || user.role;
    if (!idUsuario) {
      throw new UnauthorizedException('Usuario autenticado inválido');
    }
    return this.ordenesService.registrarDiagnostico(
      body,
      idUsuario,
      rolUsuario,
    );
  }

  @Get('mis-ordenes')
  @RequirePermissions('ordenes:diagnosticar')
  async listarMisOrdenes(
    @CurrentUser() user: JwtUser,
    @Query() filtros: FiltrarOrdenesDto,
  ) {
    const idUsuario = user.sub || user.userId;
    if (!idUsuario) throw new UnauthorizedException('Usuario autenticado inválido');
    return this.ordenesService.listarPorTecnico(idUsuario, filtros);
  }

  @Get('tecnico/:idTecnico')
  @RequireAnyPermission('ordenes:diagnosticar', 'ordenes:asignar', 'incidencias:ver')
  async listarPorTecnico(
    @Param('idTecnico', ParseUUIDPipe) idTecnico: string,
    @CurrentUser() user: JwtUser,
    @Query() filtros: FiltrarOrdenesDto,
  ) {
    const rolUsuario = (user.rol || user.role || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toUpperCase();
    const idUsuario = user.sub || user.userId;
    if (!idUsuario) throw new UnauthorizedException('Usuario autenticado inválido');

    if (rolUsuario === 'TECNICO' && idUsuario !== idTecnico) {
      throw new ForbiddenException(
        'Acceso denegado: un técnico solo puede consultar sus propias órdenes de trabajo',
      );
    }

    return this.ordenesService.listarPorTecnico(idTecnico, filtros);
  }

  @Get()
  @RequirePermissions('ordenes:asignar')
  async listarTodas(@Query() filtros: FiltrarOrdenesDto) {
    return this.ordenesService.listarTodas(filtros);
  }

  @Get(':id_orden')
  @RequireAnyPermission('ordenes:asignar', 'ordenes:diagnosticar', 'incidencias:ver')
  async obtenerPorId(@Param('id_orden', ParseUUIDPipe) id_orden: string) {
    return this.ordenesService.obtenerPorId(id_orden);
  }

  @Patch(':id_orden/diagnostico')
  @RequirePermissions('ordenes:diagnosticar')
  async actualizarDiagnostico(
    @Param('id_orden', ParseUUIDPipe) id_orden: string,
    @Body() body: ActualizarDiagnosticoDto,
    @CurrentUser() user: JwtUser,
    @Headers('if-unmodified-since') ifUnmodifiedSince?: string,
  ) {
    const idUsuario = user.sub || user.userId;
    if (!idUsuario) throw new UnauthorizedException('Usuario autenticado inválido');
    const fechaReferencia = body.fecha_referencia ?? ifUnmodifiedSince;
    return body.diagnostico_esperado !== undefined
      ? this.ordenesService.actualizarDiagnostico(
          id_orden,
          body.diagnostico_tecnico,
          idUsuario,
          user.rol || user.role,
          fechaReferencia,
          body.diagnostico_esperado,
        )
      : this.ordenesService.actualizarDiagnostico(
          id_orden,
          body.diagnostico_tecnico,
          idUsuario,
          user.rol || user.role,
          fechaReferencia,
        );
  }
}