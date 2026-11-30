import { Injectable, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

const PERMISOS_OCHO_ESTADOS_SUPERVISOR = [
  {
    nombrePermiso: 'incidencias:verificar',
    descripcion: 'Verificar resoluciones tecnicas y devolver incidencias a reparacion',
  },
  {
    nombrePermiso: 'incidencias:cerrar',
    descripcion: 'Cerrar incidencias de forma definitiva',
  },
] as const;

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);

  async onModuleInit(): Promise<void> {
    this.logger.log('Conectando a la base de datos...');
    await this.$connect();
    this.logger.log('Conexión a la base de datos establecida correctamente.');
    await this.asegurarPermisosOchoEstados();
  }

  async onModuleDestroy(): Promise<void> {
    this.logger.log('Desconectando de la base de datos...');
    await this.$disconnect();
  }

  /**
   * Garantiza de forma idempotente (sin eliminar permisos existentes) que los
   * permisos PBAC del flujo de 8 estados existan y estén asociados a SUPERVISOR
   * en despliegues donde no se ejecuta manualmente `node prisma/seed.cjs`.
   */
  private async asegurarPermisosOchoEstados(): Promise<void> {
    if (process.env.NODE_ENV === 'test') {
      return;
    }

    try {
      const rolSupervisor = await this.role.findFirst({
        where: { nombreRol: 'SUPERVISOR' },
      });
      if (!rolSupervisor) {
        return;
      }

      for (const item of PERMISOS_OCHO_ESTADOS_SUPERVISOR) {
        let permiso = await this.permiso.findFirst({
          where: { nombrePermiso: item.nombrePermiso },
        });
        if (!permiso) {
          permiso = await this.permiso.create({
            data: {
              nombrePermiso: item.nombrePermiso,
              descripcion: item.descripcion,
            },
          });
        }

        await this.rolePermiso.upsert({
          where: {
            roleId_permisoId: {
              roleId: rolSupervisor.id,
              permisoId: permiso.id,
            },
          },
          update: {},
          create: {
            roleId: rolSupervisor.id,
            permisoId: permiso.id,
          },
        });
      }

      this.logger.log(
        '[Bootstrap DB] Permisos PBAC de 8 estados (incidencias:verificar, incidencias:cerrar) verificados para SUPERVISOR.',
      );
    } catch (error) {
      this.logger.warn(
        `[Bootstrap DB] No se pudo verificar automáticamente los permisos de 8 estados: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
