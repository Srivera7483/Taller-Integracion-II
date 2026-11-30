import * as net from 'node:net';
import * as tls from 'node:tls';

export interface RedisDedupOptions {
  enabled?: boolean;
  redisUrl?: string;
  host?: string;
  port?: number;
  password?: string;
  username?: string;
  connectTimeoutMs?: number;
}

const encodeRespCommand = (args: string[]): Buffer => {
  const parts: Buffer[] = [Buffer.from(`*${args.length}\r\n`, 'utf8')];
  for (const arg of args) {
    const valBuf = Buffer.from(String(arg), 'utf8');
    parts.push(Buffer.from(`$${valBuf.length}\r\n`, 'utf8'));
    parts.push(valBuf);
    parts.push(Buffer.from('\r\n', 'utf8'));
  }
  return Buffer.concat(parts);
};

interface ParsedRespReply {
  type: '+' | '-' | ':' | '$';
  value: string | number | null;
  bytesRead: number;
}

const parseRespReply = (buf: Buffer): ParsedRespReply | null => {
  if (buf.length < 3) return null;
  const prefix = String.fromCharCode(buf[0]) as '+' | '-' | ':' | '$';
  const lineEnd = buf.indexOf('\r\n');
  if (lineEnd === -1) return null;

  const firstLine = buf.subarray(1, lineEnd).toString('utf8');
  if (prefix === '+' || prefix === '-') {
    return { type: prefix, value: firstLine, bytesRead: lineEnd + 2 };
  }
  if (prefix === ':') {
    return { type: ':', value: Number(firstLine), bytesRead: lineEnd + 2 };
  }
  if (prefix === '$') {
    const len = Number(firstLine);
    if (len === -1) {
      return { type: '$', value: null, bytesRead: lineEnd + 2 };
    }
    const totalNeeded = lineEnd + 2 + len + 2;
    if (buf.length < totalNeeded) return null;
    const payload = buf.subarray(lineEnd + 2, lineEnd + 2 + len).toString('utf8');
    return { type: '$', value: payload, bytesRead: totalNeeded };
  }
  return null;
};

/**
 * TAL-222: Cliente Redis RESP2 ligero sin dependencias externas (node:net/tls)
 * para deduplicación atómica y persistente de alertas mediante `SET key val NX EX ttl`,
 * preservando el MER relacional intacto sin agregar tablas ajenas a PostgreSQL.
 */
export class RedisDedupClient {
  private readonly enabled: boolean;
  private readonly host: string;
  private readonly port: number;
  private readonly useTls: boolean;
  private readonly username?: string;
  private readonly password?: string;
  private readonly timeoutMs: number;

  constructor(options: RedisDedupOptions = {}) {
    const hasExplicitUrl = Boolean(options.redisUrl);
    const envEnabled = process.env.REDIS_ENABLED;
    this.enabled =
      options.enabled !== undefined
        ? options.enabled
        : envEnabled !== undefined
          ? envEnabled !== 'false'
          : hasExplicitUrl || process.env.NODE_ENV !== 'test';

    const rawUrl = options.redisUrl || process.env.REDIS_URL;
    let host = options.host || process.env.REDIS_HOST || '127.0.0.1';
    let port = Number(options.port ?? process.env.REDIS_PORT ?? 6379);
    let useTls = false;
    let username = options.username;
    let password = options.password ?? process.env.REDIS_PASSWORD;

    if (rawUrl) {
      try {
        const parsed = new URL(rawUrl);
        host = parsed.hostname || host;
        port = parsed.port ? Number(parsed.port) : 6379;
        useTls = parsed.protocol === 'rediss:';
        if (parsed.username) username = decodeURIComponent(parsed.username);
        if (parsed.password) password = decodeURIComponent(parsed.password);
      } catch {
        // Conservar host/port por defecto si REDIS_URL es inválida
      }
    }

    this.host = host;
    this.port = port;
    this.useTls = useTls;
    this.username = username || undefined;
    this.password = password || undefined;
    this.timeoutMs = Math.max(
      200,
      Number(options.connectTimeoutMs ?? process.env.REDIS_CONNECT_TIMEOUT_MS ?? 1500),
    );
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * Ejecuta `SET <key> <value> NX EX <ttlSeconds>` de forma atómica en Redis.
   * - `true`: la clave NO existía y fue reservada atómicamente por esta instancia.
   * - `false`: la clave YA existía (notificación ya emitida tras reinicio o por otra réplica).
   * - `null`: Redis deshabilitado o inalcanzable (fail-open a respaldo local en memoria).
   */
  async setIfNotExists(
    key: string,
    value: string,
    ttlSeconds: number,
  ): Promise<boolean | null> {
    if (!this.enabled) return null;
    try {
      const reply = await this.executeCommand([
        'SET',
        key,
        value,
        'NX',
        'EX',
        String(Math.max(60, Math.trunc(ttlSeconds))),
      ]);
      if (reply.type === '+' && String(reply.value).toUpperCase() === 'OK') {
        return true;
      }
      if (reply.type === '$' && reply.value === null) {
        return false;
      }
      return null;
    } catch {
      return null;
    }
  }

  async del(...keys: string[]): Promise<number | null> {
    if (!this.enabled || keys.length === 0) return null;
    try {
      const reply = await this.executeCommand(['DEL', ...keys]);
      return reply.type === ':' ? Number(reply.value) : 0;
    } catch {
      return null;
    }
  }

  private executeCommand(command: string[]): Promise<ParsedRespReply> {
    const commands: string[][] = [];
    if (this.password) {
      commands.push(
        this.username
          ? ['AUTH', this.username, this.password]
          : ['AUTH', this.password],
      );
    }
    commands.push(command);

    return new Promise<ParsedRespReply>((resolve, reject) => {
      let settled = false;
      let buffer = Buffer.alloc(0);
      let repliesReceived = 0;
      let lastReply: ParsedRespReply | null = null;

      const socket = this.useTls
        ? tls.connect({ host: this.host, port: this.port })
        : net.createConnection({ host: this.host, port: this.port });

      const finish = (err: Error | null, reply?: ParsedRespReply) => {
        if (settled) return;
        settled = true;
        socket.removeAllListeners();
        socket.destroy();
        if (err) {
          reject(err);
        } else if (reply) {
          resolve(reply);
        } else {
          reject(new Error('Sin respuesta de Redis'));
        }
      };

      socket.setTimeout(this.timeoutMs);
      socket.on('timeout', () => finish(new Error(`Timeout Redis (${this.timeoutMs}ms)`)));
      socket.on('error', (err) => finish(err));
      socket.on('close', () => {
        if (!settled) {
          finish(new Error('Conexión Redis cerrada prematuramente'));
        }
      });

      socket.on('connect', () => {
        const payload = Buffer.concat(commands.map(encodeRespCommand));
        socket.write(payload);
      });

      socket.on('data', (chunk: Buffer) => {
        buffer = Buffer.concat([buffer, chunk]);
        while (buffer.length > 0) {
          const parsed = parseRespReply(buffer);
          if (!parsed) break;
          buffer = buffer.subarray(parsed.bytesRead);
          repliesReceived += 1;
          if (parsed.type === '-') {
            finish(new Error(String(parsed.value)));
            return;
          }
          lastReply = parsed;
          if (repliesReceived >= commands.length) {
            finish(null, lastReply);
            return;
          }
        }
      });
    });
  }
}
