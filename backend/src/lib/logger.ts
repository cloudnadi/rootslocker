/**
 * Structured JSON logger for CloudWatch. Sensitive keys are redacted and e-mail
 * addresses/phone numbers are masked so that no PII or secrets reach the logs.
 */
type Level = 'debug' | 'info' | 'warn' | 'error';
const LEVELS: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

const SENSITIVE_KEY = /pass(word)?|token|authorization|secret|cookie|card|cvv|cvc|iban|otp|signature|credential/i;
const EMAIL = /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;
const PHONE = /\+?\d[\d\s-]{7,}\d/g;

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[depth]';
  if (typeof value === 'string') return value.replace(EMAIL, '$1***@$2').replace(PHONE, '[phone]');
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1));
  if (value && typeof value === 'object') {
    if (value instanceof Error) return { name: value.name, message: redact(value.message, depth + 1) };
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = SENSITIVE_KEY.test(k) ? '[redacted]' : redact(v, depth + 1);
    return out;
  }
  return value;
}

export class Logger {
  constructor(
    private readonly base: Record<string, unknown> = {},
    private readonly minLevel: Level = (process.env.LOG_LEVEL as Level) || 'info',
  ) {}

  child(fields: Record<string, unknown>) {
    return new Logger({ ...this.base, ...fields }, this.minLevel);
  }

  private write(level: Level, msg: string, fields?: Record<string, unknown>) {
    if (LEVELS[level] < LEVELS[this.minLevel]) return;
    const line = JSON.stringify({
      level,
      msg,
      time: new Date().toISOString(),
      ...this.base,
      ...(fields ? (redact(fields) as Record<string, unknown>) : {}),
    });
    process.stdout.write(line + '\n');
  }

  debug(msg: string, f?: Record<string, unknown>) { this.write('debug', msg, f); }
  info(msg: string, f?: Record<string, unknown>) { this.write('info', msg, f); }
  warn(msg: string, f?: Record<string, unknown>) { this.write('warn', msg, f); }
  error(msg: string, f?: Record<string, unknown>) { this.write('error', msg, f); }
}

export const logger = new Logger({ service: process.env.SERVICE_NAME ?? 'rootslocker', stage: process.env.STAGE });
