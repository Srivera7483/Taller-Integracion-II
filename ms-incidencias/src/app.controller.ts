import { Controller, Get, Optional, ServiceUnavailableException } from '@nestjs/common';
import { AppService } from './app.service';
import { Public } from './auth/public.decorator';
import { PrismaService } from './prisma/prisma.service';

@Controller()
export class AppController {
  constructor(
    private readonly appService: AppService,
    @Optional() private readonly prisma?: PrismaService,
  ) {}

  @Get()
  @Public()
  getHello(): string {
    return this.appService.getHello();
  }

  @Get('health')
  @Public()
  async getHealth() {
    if (this.prisma && typeof this.prisma.$queryRaw === 'function') {
      try {
        await this.prisma.$queryRaw`SELECT 1`;
      } catch {
        throw new ServiceUnavailableException({
          status: 'DEGRADED',
          database: 'DOWN',
          timestamp: new Date().toISOString(),
        });
      }
    }
    return {
      status: 'UP',
      database: 'UP',
      timestamp: new Date().toISOString(),
    };
  }
}
