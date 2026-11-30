import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DailyJsonLoggerService } from './daily-json-logger.service';

describe('DailyJsonLoggerService (TAL-130)', () => {
  it('escribe JSON estructurado con rotación diaria, redacta secretos y purga archivos vencidos', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tal130-inc-logs-'));
    try {
      const expiredLog = path.join(tmpDir, 'ms-incidencias-2026-10-01.log');
      fs.writeFileSync(expiredLog, '{"msg":"expirado"}\n', 'utf8');

      let currentNow = new Date(2026, 10, 29, 23, 55, 0);
      const logger = new DailyJsonLoggerService({
        serviceName: 'ms-incidencias',
        logDir: tmpDir,
        retentionDays: 7,
        stdout: false,
        fileEnabled: true,
        now: () => currentNow,
      });

      logger.log('Solicitud con Bearer eyJhbGciOiJIUzI1NiJ9.secret.sig', 'AuthContext');
      currentNow = new Date(2026, 10, 30, 0, 5, 0);
      logger.warn('Alerta de prueba día siguiente', 'MonitorContext');
      await logger.close();

      expect(fs.existsSync(expiredLog)).toBe(false);
      const day1 = path.join(tmpDir, 'ms-incidencias-2026-11-29.log');
      const day2 = path.join(tmpDir, 'ms-incidencias-2026-11-30.log');
      expect(fs.existsSync(day1)).toBe(true);
      expect(fs.existsSync(day2)).toBe(true);

      const entry1 = JSON.parse(fs.readFileSync(day1, 'utf8').trim());
      expect(entry1.service).toBe('ms-incidencias');
      expect(entry1.level).toBe('info');
      expect(entry1.context).toBe('AuthContext');
      expect(entry1.message).toContain('Bearer [REDACTED]');
      expect(entry1.message).not.toContain('eyJhbGciOiJIUzI1NiJ9');

      const entry2 = JSON.parse(fs.readFileSync(day2, 'utf8').trim());
      expect(entry2.level).toBe('warn');
      expect(entry2.context).toBe('MonitorContext');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
