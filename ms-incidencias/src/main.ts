import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { join } from 'path';
import { AppModule } from './app.module';
import { configureHttp } from './configure-http';
import { DailyJsonLoggerService } from './common/logging/daily-json-logger.service';
import { SanitizeXssPipe } from './validators/sanitize-xss.pipe';

async function bootstrap() {
  const logger = new DailyJsonLoggerService({ serviceName: 'ms-incidencias' });
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger,
  });
  configureHttp(app);
  app.useGlobalPipes(
    new SanitizeXssPipe(),
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );

  app.useStaticAssets(join(__dirname, '..', 'uploads'), {
    prefix: '/uploads/',
  });

  await app.listen(process.env.PORT ?? 3002);
}
void bootstrap();

