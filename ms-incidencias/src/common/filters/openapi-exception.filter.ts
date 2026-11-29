import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';

@Catch()
export class OpenApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(OpenApiExceptionFilter.name);

  constructor(private readonly adapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const { httpAdapter } = this.adapterHost;
    const context = host.switchToHttp();
    const request = typeof context.getRequest === 'function' ? context.getRequest() : undefined;
    const statusCode = exception instanceof HttpException
      ? exception.getStatus()
      : HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Internal server error';
    let extraFields: Record<string, unknown> = {};

    if (exception instanceof HttpException) {
      const response = exception.getResponse();
      if (typeof response === 'string') {
        message = response;
      } else if (typeof response === 'object' && response !== null) {
        const respObj = response as Record<string, unknown>;
        extraFields = { ...respObj };
        const candidate = respObj.mensaje ?? respObj.message ?? exception.message;
        message = Array.isArray(candidate) ? candidate.join('; ') : String(candidate);
      } else {
        message = exception.message;
      }
    } else {
      this.logger.error(
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    const path =
      request && typeof httpAdapter.getRequestUrl === 'function'
        ? httpAdapter.getRequestUrl(request)
        : request?.url || '/api/v1';

    httpAdapter.reply(
      context.getResponse(),
      {
        ...extraFields,
        statusCode,
        mensaje: message,
        message,
        timestamp: new Date().toISOString(),
        path,
      },
      statusCode,
    );
  }
}
