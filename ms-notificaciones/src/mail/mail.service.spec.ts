import { ConfigService } from '@nestjs/config';
import { MailService } from './mail.service';
import * as nodemailer from 'nodemailer';

jest.mock('nodemailer');

describe('MailService', () => {
  let service: MailService;
  let configService: jest.Mocked<ConfigService>;
  let mockTransporter: any;

  beforeEach(() => {
    jest.clearAllMocks();

    mockTransporter = {
      sendMail: jest.fn().mockResolvedValue({
        messageId: '<test-message-id-12345>',
        accepted: ['test@example.com'],
      }),
    };

    (nodemailer.createTransport as jest.Mock).mockReturnValue(mockTransporter);

    configService = {
      get: jest.fn((key: string) => {
        const envs: Record<string, string> = {
          SMTP_HOST: 'smtp.gmail.com',
          SMTP_PORT: '587',
          SMTP_USER: 'test@institucion.edu',
          SMTP_PASS: 'secret',
          MAIL_FROM: 'InfraManager <notificaciones@institucion.edu>',
          NODE_ENV: 'test',
        };
        return envs[key];
      }),
    } as any;

    service = new MailService(configService);
    service.onModuleInit();
  });

  describe('inicialización del transporte', () => {
    it('debe inicializar transporte SMTP cuando están las credenciales', () => {
      expect(nodemailer.createTransport).toHaveBeenCalledWith(
        expect.objectContaining({
          host: 'smtp.gmail.com',
          port: 587,
          secure: false,
          auth: {
            user: 'test@institucion.edu',
            pass: 'secret',
          },
        }),
      );
      expect(service.isFallback()).toBe(false);
      expect(service.isConfigured()).toBe(true);
    });

    it('debe DESACTIVAR simulación y retornar fallo en desarrollo/test cuando no hay credenciales SMTP', async () => {
      configService.get.mockImplementation((key: string) => {
        if (key === 'NODE_ENV') return 'development';
        return undefined as any;
      });
      service.inicializarTransporte();

      expect(service.isFallback()).toBe(false);
      expect(service.isConfigured()).toBe(false);

      const res = await service.enviarCorreo({
        to: 'dest@institucion.edu',
        subject: 'Alerta Dev',
        html: '<p>Test</p>',
      });

      expect(res.success).toBe(false);
      expect(res.isFallback).toBe(false);
    });

    it('debe DESACTIVAR fallback en entorno de producción si faltan credenciales SMTP', async () => {
      configService.get.mockImplementation((key: string) => {
        if (key === 'NODE_ENV') return 'production';
        return undefined as any;
      });
      service.inicializarTransporte();

      expect(service.isFallback()).toBe(false);
      expect(service.isConfigured()).toBe(false);

      const res = await service.enviarCorreo({
        to: 'dest@institucion.edu',
        subject: 'Alerta Producción',
        html: '<p>Test</p>',
      });

      expect(res.success).toBe(false);
      expect(res.error).toContain('no se permite simulación en este entorno');
      expect(mockTransporter.sendMail).not.toHaveBeenCalled();
    });
  });

  describe('enviarCorreo', () => {
    it('debe enviar correo exitosamente y retornar messageId', async () => {
      const result = await service.enviarCorreo({
        to: 'destinatario@institucion.edu',
        subject: 'Prueba de Envío',
        html: '<p>Hola Mundo</p>',
      });

      expect(mockTransporter.sendMail).toHaveBeenCalledTimes(1);
      expect(result.success).toBe(true);
      expect(result.messageId).toBe('<test-message-id-12345>');
    });

    it('debe capturar error de envío sin derribar la aplicación', async () => {
      mockTransporter.sendMail.mockRejectedValueOnce(
        new Error('SMTP Connection Timeout'),
      );

      const result = await service.enviarCorreo({
        to: 'destinatario@institucion.edu',
        subject: 'Prueba de Fallo',
        html: '<p>Fallo</p>',
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain('SMTP Connection Timeout');
    });
  });

  describe('plantillas de negocio', () => {
    it('debe enviar notificación de incidencia crítica con formato HTML', async () => {
      const result = await service.enviarNotificacionIncidenciaCritica(
        'guardia@institucion.edu',
        {
          idIncidencia: 'inc-uuid-1',
          titulo: 'Fuga de Gas en Laboratorio',
          descripcion: 'Falla detectada en válvula de seguridad.',
          ubicacion: 'Edificio B - Lab 3',
        },
      );

      expect(result.success).toBe(true);
      expect(mockTransporter.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'guardia@institucion.edu',
          subject: expect.stringContaining('[ALERTA CRÍTICA]'),
          html: expect.stringContaining('Fuga de Gas en Laboratorio'),
        }),
      );
    });

    it('debe enviar notificación de asignación de orden de trabajo', async () => {
      const result = await service.enviarNotificacionOrdenAsignada(
        'tecnico@institucion.edu',
        {
          idOrden: 'ord-uuid-1',
          idIncidencia: 'inc-uuid-1',
          titulo: 'Reparación de Proyector',
          tecnico: 'Juan Pérez',
          ubicacion: 'Aula 204',
          diagnostico: 'Reemplazo de lámpara requerido',
        },
      );

      expect(result.success).toBe(true);
      expect(mockTransporter.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'tecnico@institucion.edu',
          subject: expect.stringContaining('[ORDEN ASIGNADA]'),
          html: expect.stringContaining('Reparación de Proyector'),
        }),
      );
    });

    it('debe enviar notificación de resolución / cambio de estado', async () => {
      const result = await service.enviarNotificacionIncidenciaResuelta(
        'usuario@institucion.edu',
        {
          idIncidencia: 'inc-uuid-1',
          titulo: 'Falla de Conectividad Wi-Fi',
          nuevoEstado: 'RESUELTA',
          resolucion: 'Se reinició el Access Point principal.',
          tecnico: 'María López',
        },
      );

      expect(result.success).toBe(true);
      expect(mockTransporter.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'usuario@institucion.edu',
          subject: expect.stringContaining('[ACTUALIZACIÓN]'),
          html: expect.stringContaining('RESUELTA'),
        }),
      );
    });

    it('debe enviar notificación de alerta de mantenimiento preventivo', async () => {
      const result = await service.enviarNotificacionMantenimientoPreventivo(
        'mantenimiento@institucion.edu',
        {
          idActivo: 'act-uuid-1',
          nombreActivo: 'Generador Eléctrico Principal',
          fechaProgramada: '2026-12-01',
          ubicacion: 'Subestación Central',
        },
      );

      expect(result.success).toBe(true);
      expect(mockTransporter.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'mantenimiento@institucion.edu',
          subject: expect.stringContaining('[MANTENIMIENTO PREVENTIVO]'),
          html: expect.stringContaining('Generador Eléctrico Principal'),
        }),
      );
    });

    it('debe escapar caracteres HTML peligrosos en plantillas para prevenir inyección HTML', async () => {
      const result = await service.enviarNotificacionIncidenciaCritica(
        'guardia@institucion.edu',
        {
          idIncidencia: 'inc-xss-1',
          titulo: 'Alerta <script>alert("xss")</script>',
          descripcion: 'Detalle con <b>HTML</b> & "comillas"',
        },
      );

      expect(result.success).toBe(true);
      const sentArgs = mockTransporter.sendMail.mock.calls[0][0];
      expect(sentArgs.html).not.toContain('<script>');
      expect(sentArgs.html).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
      expect(sentArgs.html).toContain('&lt;b&gt;HTML&lt;/b&gt; &amp; &quot;comillas&quot;');
    });
  });

  describe('lista blanca de destinatarios (SMTP_TEST_MODE / SMTP_ALLOWED_RECIPIENTS)', () => {
    it('permite envío real solo a destinatarios autorizados (insensible a mayúsculas y formato Nombre <email>)', async () => {
      configService.get.mockImplementation((key: string) => {
        const envs: Record<string, string> = {
          SMTP_HOST: 'smtp.gmail.com',
          SMTP_PORT: '587',
          SMTP_USER: 'test@institucion.edu',
          SMTP_PASS: 'secret',
          SMTP_TEST_MODE: 'true',
          SMTP_ALLOWED_RECIPIENTS: ' Integrante1@UCT.cl , integrante2@uct.cl ',
          NODE_ENV: 'production',
        };
        return envs[key];
      });
      service.inicializarTransporte();

      expect(service.isTestModeEnabled()).toBe(true);
      expect(service.getAllowedRecipients()).toEqual([
        'integrante1@uct.cl',
        'integrante2@uct.cl',
      ]);

      const resPermitido = await service.enviarCorreo({
        to: 'Integrante Uno <integrante1@uct.cl>',
        subject: 'Prueba autorizada',
        html: '<p>OK</p>',
      });

      expect(resPermitido.success).toBe(true);
      expect(resPermitido.blockedByWhitelist).toBeUndefined();
      expect(mockTransporter.sendMail).toHaveBeenCalledTimes(1);
      expect(mockTransporter.sendMail).toHaveBeenLastCalledWith(
        expect.objectContaining({
          to: 'integrante1@uct.cl',
          subject: 'Prueba autorizada',
        }),
      );

      const resMultiples = await service.enviarCorreo({
        to: ' Integrante Uno <INTEGRANTE1@UCT.cl> ; integrante2@uct.cl ',
        subject: 'Prueba múltiple autorizada',
        html: '<p>OK</p>',
      });

      expect(resMultiples.success).toBe(true);
      expect(resMultiples.blockedByWhitelist).toBeUndefined();
      expect(mockTransporter.sendMail).toHaveBeenCalledTimes(2);
      expect(mockTransporter.sendMail).toHaveBeenLastCalledWith(
        expect.objectContaining({
          to: 'integrante1@uct.cl, integrante2@uct.cl',
          subject: 'Prueba múltiple autorizada',
        }),
      );
    });

    it('conserva el destinatario original cuando SMTP_TEST_MODE=false', async () => {
      configService.get.mockImplementation((key: string) => {
        const envs: Record<string, string> = {
          SMTP_HOST: 'smtp.gmail.com',
          SMTP_PORT: '587',
          SMTP_USER: 'test@institucion.edu',
          SMTP_PASS: 'secret',
          SMTP_TEST_MODE: 'false',
          SMTP_ALLOWED_RECIPIENTS: 'integrante1@uct.cl',
          NODE_ENV: 'production',
        };
        return envs[key];
      });
      service.inicializarTransporte();

      const destinatarioOriginal = 'Usuario Externo <externo@gmail.com>';
      const res = await service.enviarCorreo({
        to: destinatarioOriginal,
        subject: 'Envío normal',
        html: '<p>Normal</p>',
      });

      expect(res.success).toBe(true);
      expect(res.blockedByWhitelist).toBeUndefined();
      expect(mockTransporter.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: destinatarioOriginal,
        }),
      );
    });

    it('bloquea envío a correos externos no autorizados sin invocar Nodemailer ni lanzar error', async () => {
      configService.get.mockImplementation((key: string) => {
        const envs: Record<string, string> = {
          SMTP_HOST: 'smtp.gmail.com',
          SMTP_PORT: '587',
          SMTP_USER: 'test@institucion.edu',
          SMTP_PASS: 'secret',
          SMTP_TEST_MODE: 'true',
          SMTP_ALLOWED_RECIPIENTS: 'integrante1@uct.cl',
          NODE_ENV: 'production',
        };
        return envs[key];
      });
      service.inicializarTransporte();

      const resBloqueado = await service.enviarCorreo({
        to: 'pepe@gmail.com',
        subject: 'Notificación no autorizada',
        html: '<p>No debe salir</p>',
      });

      expect(resBloqueado.success).toBe(true);
      expect(resBloqueado.blockedByWhitelist).toBe(true);
      expect(mockTransporter.sendMail).not.toHaveBeenCalled();

      // Si hay mezcla de destinatario autorizado y uno externo, bloquea todo el envío
      const resMixto = await service.enviarCorreo({
        to: 'integrante1@uct.cl, pepe@gmail.com',
        subject: 'Mixto',
        html: '<p>No debe salir</p>',
      });

      expect(resMixto.blockedByWhitelist).toBe(true);
      expect(mockTransporter.sendMail).not.toHaveBeenCalled();
    });

    it('aplica fail-closed y bloquea todos los envíos si SMTP_TEST_MODE=true y SMTP_ALLOWED_RECIPIENTS está vacío', async () => {
      configService.get.mockImplementation((key: string) => {
        const envs: Record<string, string> = {
          SMTP_HOST: 'smtp.gmail.com',
          SMTP_PORT: '587',
          SMTP_USER: 'test@institucion.edu',
          SMTP_PASS: 'secret',
          SMTP_TEST_MODE: 'true',
          SMTP_ALLOWED_RECIPIENTS: '   ',
          NODE_ENV: 'production',
        };
        return envs[key];
      });
      service.inicializarTransporte();

      const res = await service.enviarCorreo({
        to: 'cualquiera@uct.cl',
        subject: 'Bloqueo fail-closed',
        html: '<p>Test</p>',
      });

      expect(res.success).toBe(true);
      expect(res.blockedByWhitelist).toBe(true);
      expect(mockTransporter.sendMail).not.toHaveBeenCalled();
    });
  });
});
