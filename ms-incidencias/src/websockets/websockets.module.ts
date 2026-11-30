import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { IncidenciasGateway } from './incidencias.gateway';

@Module({
  imports: [AuthModule],
  providers: [IncidenciasGateway],
  exports: [IncidenciasGateway],
})
export class WebsocketsModule {}
