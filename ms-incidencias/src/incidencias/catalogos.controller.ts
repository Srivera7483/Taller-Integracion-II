import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthenticatedOnly } from '../auth/permissions.decorator';
import { PermissionsGuard } from '../auth/permissions.guard';
import { IncidenciasService } from './incidencias.service';

@Controller()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@AuthenticatedOnly()
export class CatalogosController {
  constructor(private readonly incidenciasService: IncidenciasService) {}

  @Get('estados-incidencia')
  listarEstados() {
    return this.incidenciasService.listarEstados();
  }

  @Get('estados-incidencia/transiciones')
  listarTransicionesEstados() {
    return this.incidenciasService.listarTransicionesEstados();
  }

  @Get('tipos-evidencia')
  listarTiposEvidencia() {
    return this.incidenciasService.listarTiposEvidencia();
  }
}
