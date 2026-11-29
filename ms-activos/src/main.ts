import 'dotenv/config';
import { Logger, ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { AppModule, resolveJwtSecret } from './app.module';
import { OpenApiExceptionFilter } from './openapi-exception.filter';

async function bootstrap() {
  if (!process.env.DATABASE_URL?.trim()) {
    Logger.error(
      '[Configuración Crítica] Falta definir DATABASE_URL en las variables de entorno de ms-activos.',
      'Bootstrap',
    );
    process.exit(1);
  }
  resolveJwtSecret();

  const app = await NestFactory.create(AppModule);

  const port = Number(process.env.PORT ?? 3003);

  // Configurar el prefijo global exigido por el contrato (RNF3), excluyendo /health para monitoreo
  app.setGlobalPrefix('api/v1', { exclude: ['health'] });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );

  app.useGlobalFilters(new OpenApiExceptionFilter(app.get(HttpAdapterHost)));

  await app.listen(port);
  Logger.log(`MS Activos ejecutándose en el puerto ${port}`, 'Bootstrap');
}
void bootstrap();