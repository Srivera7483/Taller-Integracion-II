import { ArgumentsHost, HttpException, HttpStatus } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { OpenApiExceptionFilter } from './openapi-exception.filter';

describe('OpenApiExceptionFilter', () => {
  let filter: OpenApiExceptionFilter;
  let mockHttpAdapter: { reply: jest.Mock };
  let mockAdapterHost: HttpAdapterHost;
  let mockArgumentsHost: ArgumentsHost;
  let mockResponse: Record<string, unknown>;

  beforeEach(() => {
    mockHttpAdapter = { reply: jest.fn(), getRequestUrl: jest.fn().mockReturnValue('/api/v1/incidencias') } as any;
    mockAdapterHost = { httpAdapter: mockHttpAdapter as any } as HttpAdapterHost;
    mockResponse = {};

    mockArgumentsHost = {
      switchToHttp: jest.fn().mockReturnValue({
        getResponse: jest.fn().mockReturnValue(mockResponse),
        getRequest: jest.fn().mockReturnValue({ url: '/api/v1/incidencias' }),
      }),
    } as unknown as ArgumentsHost;

    filter = new OpenApiExceptionFilter(mockAdapterHost);
  });

  it('debe estructurar el error con las propiedades obligatorias del esquema Error de OpenAPI', () => {
    const exception = new HttpException('Ocurrió un error', HttpStatus.BAD_REQUEST);

    filter.catch(exception, mockArgumentsHost);

    expect(mockHttpAdapter.reply).toHaveBeenCalledWith(
      mockResponse,
      expect.objectContaining({
        statusCode: HttpStatus.BAD_REQUEST,
        mensaje: 'Ocurrió un error',
        message: 'Ocurrió un error',
        path: '/api/v1/incidencias',
        timestamp: expect.any(String),
      }),
      HttpStatus.BAD_REQUEST,
    );
  });

  it('debe concatenar arreglos de mensajes en un solo string', () => {
    const exception = new HttpException(
      { message: ['El título es obligatorio', 'Categoría inválida'] },
      HttpStatus.UNPROCESSABLE_ENTITY,
    );

    filter.catch(exception, mockArgumentsHost);

    expect(mockHttpAdapter.reply).toHaveBeenCalledWith(
      mockResponse,
      expect.objectContaining({
        statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
        mensaje: 'El título es obligatorio; Categoría inválida',
        message: 'El título es obligatorio; Categoría inválida',
        path: '/api/v1/incidencias',
      }),
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  });
});
