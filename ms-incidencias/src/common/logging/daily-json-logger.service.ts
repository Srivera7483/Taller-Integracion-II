import { LoggerService } from '@nestjs/common';
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface DailyJsonLoggerOptions {
  serviceName?: string;
  logDir?: string;
  retentionDays?: number;
  fileEnabled?: boolean;
  stdout?: boolean;
  now?: () => Date;
}

const DEFAULT_RETENTION_DAYS = 14;

const formatDateKey = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const redactSensitiveText = (raw: string): string =>
  raw
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/(password|contrasena|token|secret|api[_-]?key)["']?\s*[:=]\s*["']?[^"',\s}]+/gi, '$1=[REDACTED]');

/**
 * TAL-130: Logger estructurado JSON con rotación diaria de archivos para ms-incidencias.
 * Emite siempre JSON estructurado a stdout (Kubero/Docker) y escribe archivos rotativos
 * `logs/ms-incidencias-YYYY-MM-DD.log` con limpieza automática por retención y degradación
 * segura a stdout-only si el sistema de archivos es de solo lectura.
 */
export class DailyJsonLoggerService implements LoggerService {
  private readonly serviceName: string;
  private readonly logDir: string;
  private readonly retentionDays: number;
  private readonly writeToStdout: boolean;
  private readonly nowProvider: () => Date;
  private fileWriteDisabled: boolean;
  private currentDateKey: string | null = null;
  private currentStream: fs.WriteStream | null = null;

  constructor(options: DailyJsonLoggerOptions = {}) {
    this.serviceName = options.serviceName || 'ms-incidencias';
    this.logDir =
      options.logDir ||
      process.env.LOG_DIR ||
      path.resolve(process.cwd(), 'logs');
    this.retentionDays = Number(
      options.retentionDays ??
        process.env.LOG_RETENTION_DAYS ??
        DEFAULT_RETENTION_DAYS,
    );
    this.writeToStdout = options.stdout !== false;
    this.nowProvider = options.now || (() => new Date());

    const envFlag = process.env.LOG_TO_FILE;
    const enabled =
      options.fileEnabled !== undefined
        ? options.fileEnabled
        : envFlag !== undefined
          ? envFlag !== 'false'
          : process.env.NODE_ENV !== 'test';
    this.fileWriteDisabled = !enabled;
  }

  log(message: unknown, ...optionalParams: unknown[]) {
    this.writeEntry('info', message, optionalParams);
  }

  error(message: unknown, ...optionalParams: unknown[]) {
    this.writeEntry('error', message, optionalParams);
  }

  warn(message: unknown, ...optionalParams: unknown[]) {
    this.writeEntry('warn', message, optionalParams);
  }

  debug(message: unknown, ...optionalParams: unknown[]) {
    if (process.env.LOG_LEVEL === 'debug' || process.env.LOG_LEVEL === 'verbose') {
      this.writeEntry('debug', message, optionalParams);
    }
  }

  verbose(message: unknown, ...optionalParams: unknown[]) {
    if (process.env.LOG_LEVEL === 'verbose') {
      this.writeEntry('verbose', message, optionalParams);
    }
  }

  async close(): Promise<void> {
    if (!this.currentStream) return;
    const stream = this.currentStream;
    this.currentStream = null;
    await new Promise<void>((resolve) => {
      stream.end(() => resolve());
    });
  }

  private pruneExpiredFiles(now: Date): void {
    if (!Number.isFinite(this.retentionDays) || this.retentionDays <= 0) {
      return;
    }
    const cutoffMs = now.getTime() - this.retentionDays * 24 * 60 * 60 * 1000;
    const escapedPrefix = this.serviceName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`^${escapedPrefix}-(\\d{4}-\\d{2}-\\d{2})\\.log$`);
    try {
      for (const file of fs.readdirSync(this.logDir)) {
        const match = file.match(regex);
        if (!match) continue;
        const fileDateMs = Date.parse(`${match[1]}T00:00:00Z`);
        if (!Number.isNaN(fileDateMs) && fileDateMs < cutoffMs) {
          try {
            fs.unlinkSync(path.join(this.logDir, file));
          } catch {
            // Ignorar archivos ya eliminados o bloqueados
          }
        }
      }
    } catch {
      // Ignorar si el directorio aún no es legible
    }
  }

  private ensureStream(now: Date): fs.WriteStream | null {
    if (this.fileWriteDisabled) return null;
    const dateKey = formatDateKey(now);
    if (this.currentStream && this.currentDateKey === dateKey) {
      return this.currentStream;
    }

    if (this.currentStream) {
      try {
        this.currentStream.end();
      } catch {
        // Ignorar
      }
      this.currentStream = null;
    }

    try {
      fs.mkdirSync(this.logDir, { recursive: true });
      this.pruneExpiredFiles(now);
      const filePath = path.join(this.logDir, `${this.serviceName}-${dateKey}.log`);
      const stream = fs.createWriteStream(filePath, { flags: 'a', encoding: 'utf8' });
      stream.on('error', () => {
        this.fileWriteDisabled = true;
        this.currentStream = null;
      });
      this.currentStream = stream;
      this.currentDateKey = dateKey;
      return stream;
    } catch {
      this.fileWriteDisabled = true;
      this.currentStream = null;
      return null;
    }
  }

  private writeEntry(
    level: 'info' | 'warn' | 'error' | 'debug' | 'verbose',
    message: unknown,
    optionalParams: unknown[],
  ): void {
    const now = this.nowProvider();
    let context: string | undefined;
    let stack: string | undefined;

    if (optionalParams.length > 0) {
      const last = optionalParams[optionalParams.length - 1];
      if (typeof last === 'string') {
        context = last;
      }
      if (level === 'error' && optionalParams.length >= 2 && typeof optionalParams[0] === 'string') {
        stack = redactSensitiveText(optionalParams[0]);
      }
    }

    const rawMessage =
      message instanceof Error
        ? message.message
        : typeof message === 'string'
          ? message
          : JSON.stringify(message);

    const record: Record<string, unknown> = {
      timestamp: now.toISOString(),
      level,
      service: this.serviceName,
      ...(context ? { context } : {}),
      message: redactSensitiveText(String(rawMessage ?? '')),
      ...(stack ? { stack } : {}),
    };

    const line = `${JSON.stringify(record)}\n`;
    if (this.writeToStdout) {
      const out = level === 'error' ? process.stderr : process.stdout;
      out.write(line);
    }

    const stream = this.ensureStream(now);
    if (stream) {
      try {
        stream.write(line);
      } catch {
        this.fileWriteDisabled = true;
      }
    }
  }
}
