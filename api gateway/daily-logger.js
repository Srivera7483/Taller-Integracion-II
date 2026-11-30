const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_RETENTION_DAYS = 14;

const formatLocalDateKey = (date = new Date()) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
};

const pruneExpiredLogFiles = (logDir, prefix, retentionDays, now = new Date()) => {
    if (!Number.isFinite(retentionDays) || retentionDays <= 0) {
        return 0;
    }

    const cutoffMs = now.getTime() - retentionDays * 24 * 60 * 60 * 1000;
    const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`^${escapedPrefix}-(\\d{4}-\\d{2}-\\d{2})\\.log$`);
    let removed = 0;

    try {
        const entries = fs.readdirSync(logDir);
        for (const name of entries) {
            const match = name.match(pattern);
            if (!match) continue;
            const fileDateMs = Date.parse(`${match[1]}T00:00:00Z`);
            if (!Number.isNaN(fileDateMs) && fileDateMs < cutoffMs) {
                try {
                    fs.unlinkSync(path.join(logDir, name));
                    removed += 1;
                } catch {
                    // Ignorar archivos bloqueados o ya eliminados
                }
            }
        }
    } catch {
        // Ignorar si el directorio aún no existe o no es legible
    }

    return removed;
};

/**
 * TAL-130: Stream de logging estructurado JSON con rotación diaria de archivos
 * y limpieza por retención. Siempre mantiene salida a stdout (compatible con Kubero/Docker)
 * y degrada limpiamente a stdout-only si el sistema de archivos es de solo lectura.
 */
const createDailyJsonLogStream = (options = {}) => {
    const prefix = options.prefix || 'gateway';
    const logDir = options.logDir || process.env.LOG_DIR || path.join(__dirname, 'logs');
    const retentionDays = Number(
        options.retentionDays ?? process.env.LOG_RETENTION_DAYS ?? DEFAULT_RETENTION_DAYS,
    );
    const writeToStdout = options.stdout !== false;
    const nowProvider = typeof options.now === 'function' ? options.now : () => new Date();

    const envFileFlag = process.env.LOG_TO_FILE;
    const fileEnabled =
        options.fileEnabled !== undefined
            ? Boolean(options.fileEnabled)
            : envFileFlag !== undefined
              ? envFileFlag !== 'false'
              : process.env.NODE_ENV !== 'test';

    let currentDateKey = null;
    let currentStream = null;
    let fileWriteDisabled = !fileEnabled;

    const ensureStreamForDate = (date) => {
        if (fileWriteDisabled) return null;

        const dateKey = formatLocalDateKey(date);
        if (currentStream && currentDateKey === dateKey) {
            return currentStream;
        }

        if (currentStream) {
            try {
                currentStream.end();
            } catch {
                // Ignorar error de cierre previo
            }
            currentStream = null;
        }

        try {
            fs.mkdirSync(logDir, { recursive: true });
            pruneExpiredLogFiles(logDir, prefix, retentionDays, date);
            const filePath = path.join(logDir, `${prefix}-${dateKey}.log`);
            const stream = fs.createWriteStream(filePath, { flags: 'a', encoding: 'utf8' });
            stream.on('error', () => {
                fileWriteDisabled = true;
                currentStream = null;
            });
            currentStream = stream;
            currentDateKey = dateKey;
            return currentStream;
        } catch {
            // Fail-open a stdout si el contenedor tiene FS read-only
            fileWriteDisabled = true;
            currentStream = null;
            return null;
        }
    };

    return {
        write(chunk) {
            const line = typeof chunk === 'string' ? chunk : String(chunk);
            if (writeToStdout) {
                process.stdout.write(line);
            }
            const stream = ensureStreamForDate(nowProvider());
            if (stream) {
                try {
                    stream.write(line);
                } catch {
                    fileWriteDisabled = true;
                }
            }
        },
        getCurrentLogPath() {
            if (fileWriteDisabled || !currentDateKey) return null;
            return path.join(logDir, `${prefix}-${currentDateKey}.log`);
        },
        close() {
            return new Promise((resolve) => {
                if (!currentStream) {
                    resolve();
                    return;
                }
                const streamToClose = currentStream;
                currentStream = null;
                streamToClose.end(() => resolve());
            });
        },
    };
};

const SENSITIVE_REDACT_PATHS = [
    'req.headers.authorization',
    'req.headers["x-internal-api-key"]',
    'req.headers["x-admin-api-key"]',
    '*.password',
    '*.contrasena',
    '*.token',
    '*.accessToken',
    '*.refreshToken',
];

module.exports = {
    createDailyJsonLogStream,
    pruneExpiredLogFiles,
    formatLocalDateKey,
    SENSITIVE_REDACT_PATHS,
    DEFAULT_RETENTION_DAYS,
};
