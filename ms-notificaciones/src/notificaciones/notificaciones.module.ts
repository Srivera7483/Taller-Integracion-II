import { Module, forwardRef } from '@nestjs/common';
import { NotificacionesController } from './notificaciones.controller';
import { NotificacionesService } from './notificaciones.service';
import { RabbitmqModule } from '../rabbitmq/rabbitmq.module';
import { InternalAuthGuard } from '../common/guards/internal-auth.guard';

@Module({
  imports: [forwardRef(() => RabbitmqModule)],
  controllers: [NotificacionesController],
  providers: [NotificacionesService, InternalAuthGuard],
  exports: [NotificacionesService],
})
export class NotificacionesModule {}
