import {
  Body,
  Controller,
  Get,
  Headers,
  HttpStatus,
  UnauthorizedException,
  Param,
  ParseFilePipeBuilder,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  UsePipes,
  ForbiddenException,
} from '@nestjs/common';
import type { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import {
  RequireAnyPermission,
  RequirePermissions,
} from '../auth/permissions.decorator';
import type { JwtUser } from '../auth/auth.types';
import { CrearEvidenciaDto } from './dto/crear-evidencia.dto';
import { CrearIncidenciaDto } from './dto/crear-incidencia.dto';
import { ActualizarEstadoDto } from './dto/actualizar-estado.dto';
import { ClasificarPrioridadDto } from './dto/clasificar-prioridad.dto';
import { ResolverIncidenciaDto } from './dto/resolver-incidencia.dto';
import { ListarIncidenciasQueryDto } from './dto/listar-incidencias-query.dto';
import { PrioridadDinamicaQueryDto } from './dto/prioridad-dinamica-query.dto';
import { ExportarIncidenciasQueryDto } from './dto/exportar-incidencias-query.dto';
import { PERMISOS_CAMBIO_ESTADO_PATCH } from './estados-incidencia.config';
import { IncidenciasService } from './incidencias.service';
import { FileMimeValidationPipe } from '../validators/file-mime.pipe';

@Controller('incidencias')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class IncidenciasController {
  constructor(private readonly incidenciasService: IncidenciasService) { }

  @Get()
  @RequirePermissions('incidencias:ver')
  listar(
    @Query() query: ListarIncidenciasQueryDto,
    @Headers('authorization') authHeader?: string,
  ) {
    return authHeader
      ? this.incidenciasService.listar(query, authHeader)
      : this.incidenciasService.listar(query);
  }

  @Get('resumen')
  @RequirePermissions('incidencias:ver')
  obtenerResumenMetricas() {
    return this.incidenciasService.obtenerResumenMetricas();
  }

  @Get('estadisticas/tiempo-resolucion')
  @RequirePermissions('estadisticas:ver')
  obtenerEstadisticasTiempoResolucion(
    @Headers('authorization') authHeader?: string,
  ) {
    return this.incidenciasService.obtenerEstadisticasTiempoResolucion(authHeader);
  }

  @Get('prioridades-dinamicas')
  @RequirePermissions('incidencias:ver')
  obtenerReportePrioridades(@Query() query: PrioridadDinamicaQueryDto) {
    return this.incidenciasService.obtenerReportePrioridades(query);
  }

  @Get('exportar')
  @RequirePermissions('reportes:exportar')
  async exportar(
    @Query() query: ExportarIncidenciasQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const resultado = await this.incidenciasService.exportarIncidencias(query);

    res.setHeader('Content-Type', resultado.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${resultado.filename}"`,
    );

    return new StreamableFile(resultado.buffer, {
      type: resultado.contentType,
      disposition: `attachment; filename="${resultado.filename}"`,
    });
  }

  @Post()
  @RequirePermissions('incidencias:crear')
  crear(
    @Body() body: CrearIncidenciaDto,
    @CurrentUser() usuario: JwtUser,
    @Headers('authorization') authHeader?: string,
  ) {
    const idUsuario = usuario.sub || usuario.userId;
    if (!idUsuario) throw new UnauthorizedException('Usuario autenticado inválido');
    const permisos = usuario.permissions;
    // Un usuario sin `incidencias:clasificar_prioridad` no puede fijar una prioridad
    // inicial explicita distinta de la neutra (se rechaza con 403). Cuando omite la
    // prioridad (o envia la neutra), la incidencia queda "Sin clasificar" (null) hasta
    // que un Supervisor la clasifique (ver IncidenciasService.crear).
    if (
      body.prioridad !== undefined &&
      body.prioridad !== 'media' &&
      !permisos?.includes('incidencias:clasificar_prioridad')
    ) {
      throw new ForbiddenException(
        'No tienes permiso para establecer la prioridad inicial',
      );
    }
    if (Array.isArray(permisos)) {
      return this.incidenciasService.crear(
        body,
        idUsuario,
        usuario.email,
        authHeader,
        permisos,
      );
    }
    return authHeader
      ? this.incidenciasService.crear(body, idUsuario, usuario.email, authHeader)
      : this.incidenciasService.crear(body, idUsuario, usuario.email);
  }

  @Get(':id_incidencia/prioridad-dinamica')
  @RequirePermissions('incidencias:ver')
  obtenerPrioridadDinamica(
    @Param('id_incidencia', ParseUUIDPipe) id: string,
    @Query() query: PrioridadDinamicaQueryDto,
  ) {
    return this.incidenciasService.obtenerPrioridadDinamica(id, query);
  }

  @Get(':id_incidencia')
  @RequirePermissions('incidencias:ver')
  obtener(
    @Param('id_incidencia', ParseUUIDPipe) id: string,
    @Headers('authorization') authHeader?: string,
  ) {
    return authHeader
      ? this.incidenciasService.obtener(id, authHeader)
      : this.incidenciasService.obtener(id);
  }

  @Patch(':id_incidencia/estado')
  @RequireAnyPermission(...PERMISOS_CAMBIO_ESTADO_PATCH)
  async actualizarEstado(
    @Param('id_incidencia', ParseUUIDPipe) incidenciaId: string,
    @Body() body: ActualizarEstadoDto,
    @CurrentUser() usuario: JwtUser,
    @Headers('authorization') authHeader?: string,
    @Headers('if-unmodified-since') ifUnmodifiedSince?: string,
  ) {
    const idUsuario = usuario.sub || usuario.userId;
    const rolUsuario = usuario.rol || usuario.role;
    if (!idUsuario || !rolUsuario) {
      throw new UnauthorizedException('Usuario autenticado inválido');
    }

    const comentario = body.comentario ?? body.motivo_rechazo;
    const fechaReferencia = body.fecha_referencia ?? ifUnmodifiedSince;

    return fechaReferencia
      ? this.incidenciasService.actualizarEstado(
          incidenciaId,
          body.id_estado,
          idUsuario,
          rolUsuario,
          usuario.email,
          authHeader,
          comentario,
          usuario.permissions,
          fechaReferencia,
        )
      : this.incidenciasService.actualizarEstado(
          incidenciaId,
          body.id_estado,
          idUsuario,
          rolUsuario,
          usuario.email,
          authHeader,
          comentario,
          usuario.permissions,
        );
  }

  @Patch(':id_incidencia/prioridad')
  @RequirePermissions('incidencias:clasificar_prioridad')
  async clasificarPrioridad(
    @Param('id_incidencia', ParseUUIDPipe) idIncidencia: string,
    @Body() body: ClasificarPrioridadDto,
    @CurrentUser() usuario?: JwtUser,
    @Headers('authorization') authHeader?: string,
    @Headers('if-unmodified-since') ifUnmodifiedSince?: string,
  ) {
    const idUsuario = usuario?.sub || usuario?.userId;
    const fechaReferencia = body.fecha_referencia ?? ifUnmodifiedSince;
    return fechaReferencia
      ? this.incidenciasService.clasificarPrioridad(
          idIncidencia,
          body.prioridad,
          authHeader,
          idUsuario,
          body.comentario,
          fechaReferencia,
        )
      : this.incidenciasService.clasificarPrioridad(
          idIncidencia,
          body.prioridad,
          authHeader,
          idUsuario,
          body.comentario,
        );
  }

  /**
   * Alias negociado con TI-IV: PATCH /incidencias/{id_incidencia}/clasificacion.
   * Equivalente a PATCH /incidencias/{id_incidencia}/prioridad, protegido con PBAC
   * (incidencias:clasificar_prioridad) y con soporte de comentario opcional.
   */
  @Patch(':id_incidencia/clasificacion')
  @RequirePermissions('incidencias:clasificar_prioridad')
  async clasificarPrioridadAlias(
    @Param('id_incidencia', ParseUUIDPipe) idIncidencia: string,
    @Body() body: ClasificarPrioridadDto,
    @CurrentUser() usuario?: JwtUser,
    @Headers('authorization') authHeader?: string,
    @Headers('if-unmodified-since') ifUnmodifiedSince?: string,
  ) {
    const idUsuario = usuario?.sub || usuario?.userId;
    const fechaReferencia = body.fecha_referencia ?? ifUnmodifiedSince;
    return fechaReferencia
      ? this.incidenciasService.clasificarPrioridad(
          idIncidencia,
          body.prioridad,
          authHeader,
          idUsuario,
          body.comentario,
          fechaReferencia,
        )
      : this.incidenciasService.clasificarPrioridad(
          idIncidencia,
          body.prioridad,
          authHeader,
          idUsuario,
          body.comentario,
        );
  }

  @Patch(':id_incidencia/resolver')
  @RequirePermissions('incidencias:resolver')
  async resolverIncidencia(
    @Param('id_incidencia', ParseUUIDPipe) idIncidencia: string,
    @CurrentUser() usuario: JwtUser,
    @Body() body?: ResolverIncidenciaDto,
    @Headers('authorization') authHeader?: string,
    @Headers('if-unmodified-since') ifUnmodifiedSince?: string,
  ) {
    const idUsuario = usuario.sub || usuario.userId;
    const rolUsuario = usuario.rol || usuario.role;
    if (!idUsuario || !rolUsuario) {
      throw new UnauthorizedException('Usuario autenticado inválido');
    }

    const fechaReferencia = body?.fecha_referencia ?? ifUnmodifiedSince;
    return fechaReferencia
      ? this.incidenciasService.resolverIncidencia(
          idIncidencia,
          idUsuario,
          rolUsuario,
          usuario.email,
          authHeader,
          body?.comentario,
          usuario.permissions,
          fechaReferencia,
        )
      : this.incidenciasService.resolverIncidencia(
          idIncidencia,
          idUsuario,
          rolUsuario,
          usuario.email,
          authHeader,
          body?.comentario,
          usuario.permissions,
        );
  }

  @Get(':id_incidencia/historial')
  @RequirePermissions('incidencias:ver')
  listarHistorial(
    @Param('id_incidencia', ParseUUIDPipe) id: string,
    @Headers('authorization') authHeader?: string,
  ) {
    return authHeader
      ? this.incidenciasService.listarHistorial(id, authHeader)
      : this.incidenciasService.listarHistorial(id);
  }

  @Get(':id_incidencia/evidencias')
  @RequirePermissions('incidencias:ver')
  listarEvidencias(@Param('id_incidencia', ParseUUIDPipe) id: string) {
    return this.incidenciasService.listarEvidencias(id);
  }

  @Post(':id_incidencia/evidencias')
  @RequirePermissions('evidencias:subir')
  @UseInterceptors(FileInterceptor('file'))
  crearEvidencia(
    @Param('id_incidencia', ParseUUIDPipe) id: string,
    @Body() body: CrearEvidenciaDto,
    @CurrentUser() usuario: JwtUser,
    @UploadedFile(new FileMimeValidationPipe({ required: false })) file?: any,
  ) {
    if (file) {
      return this.incidenciasService.crearEvidencia(id, body, file, usuario);
    }
    return this.incidenciasService.crearEvidencia(id, body, undefined, usuario);
  }

  @Post(':id_incidencia/evidencias/upload')
  @RequirePermissions('evidencias:subir')
  @UseInterceptors(FileInterceptor('file'))
  async uploadEvidencia(
    @Param('id_incidencia', ParseUUIDPipe) id: string,
    @Body('id_tipo_evidencia') id_tipo_evidencia: string,
    @UploadedFile(new FileMimeValidationPipe({ required: true })) file: any,
    @CurrentUser() usuario: JwtUser,
  ) {
    return this.incidenciasService.procesarYGuardarEvidencia(
      id,
      Number(id_tipo_evidencia),
      file,
      usuario,
    );
  }
}

/**
 * TAL-128: Controlador para la ruta directa /api/v1/estadisticas/tiempo-resolucion.
 * Expone las métricas de MTTR e indicadores globales bajo el prefijo /api/v1/estadisticas.
 */
@Controller('estadisticas')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class EstadisticasController {
  constructor(private readonly incidenciasService: IncidenciasService) { }

  @Get('tiempo-resolucion')
  @RequirePermissions('estadisticas:ver')
  obtenerEstadisticasTiempoResolucion(
    @Headers('authorization') authHeader?: string,
  ) {
    return this.incidenciasService.obtenerEstadisticasTiempoResolucion(authHeader);
  }
}