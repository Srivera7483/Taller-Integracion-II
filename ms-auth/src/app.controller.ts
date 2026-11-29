import { Controller, Get, Optional, ServiceUnavailableException } from '@nestjs/common';
import { AppService } from './app.service.js';
import { PrismaService } from './prisma/prisma.service.js';

@Controller()
export class AppController {
  constructor(
    private readonly appService: AppService,
    @Optional() private readonly prisma?: PrismaService,
  ) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  @Get('health')
  async getHealth() {
    try {
      if (typeof (this.prisma as any)?.$queryRaw === 'function') {
        await this.prisma!.$queryRaw`SELECT 1`;
      }
      return {
        status: 'UP',
        service: 'ms-auth',
        database: 'UP',
        timestamp: new Date().toISOString(),
      };
    } catch {
      throw new ServiceUnavailableException({
        status: 'DOWN',
        service: 'ms-auth',
        database: 'DOWN',
        mensaje: 'Base de datos de autenticación no disponible',
        timestamp: new Date().toISOString(),
      });
    }
  }
}
