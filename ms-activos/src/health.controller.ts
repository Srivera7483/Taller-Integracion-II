import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { Public } from './permissions.decorator';
import { PrismaService } from './prisma.service';

@Controller()
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get('health')
  async getHealth() {
    try {
      if (typeof (this.prisma as any)?.$queryRaw === 'function') {
        await this.prisma.$queryRaw`SELECT 1`;
      }
      return {
        status: 'UP',
        service: 'ms-activos',
        database: 'UP',
        timestamp: new Date().toISOString(),
      };
    } catch {
      throw new ServiceUnavailableException({
        status: 'DOWN',
        service: 'ms-activos',
        database: 'DOWN',
        mensaje: 'Base de datos de activos no disponible',
        timestamp: new Date().toISOString(),
      });
    }
  }
}
