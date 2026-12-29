import { ArgumentsHost, Catch, HttpException, Logger } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Request } from 'express';
import { describeError, framesOf } from './safe-error';

/**
 * ⚕️ Every error no other filter took (2026-12-30). The answer is exactly the one
 * Nest gives by itself; what differs is the log. Nest logs the error's message,
 * which can hold a patient's data (safe-error.ts), and not which route failed;
 * and it logs nothing of a 502 or 503 the code answered on purpose.
 *
 * A refusal (4xx) of ours is not logged: it is an answer, not a fault.
 */
@Catch()
export class AllExceptionsFilter extends BaseExceptionFilter {
  private readonly log = new Logger('RequestFailed');

  catch(exception: unknown, host: ArgumentsHost): void {
    const known = exception instanceof HttpException;
    const http = known ? exception : asHttp(exception);
    const status = http.getStatus();
    try {
      const line = `${status} ${where(host)}: ${describeError(exception)}`;
      if (!known && status >= 500) this.log.error(line, framesOf(exception));
      else if (!known || status >= 500) this.log.warn(line);
    } catch {
      this.log.error(`${status}: an error that could not be described`);
    }
    super.catch(http, host);
  }
}

/** As BaseExceptionFilter answers what is not an HttpException. */
function asHttp(e: unknown): HttpException {
  // Express's own (a body over the limit): it carries its status and words.
  const { statusCode, message } = (e ?? {}) as Record<string, unknown>;
  if (typeof statusCode === 'number' && statusCode >= 400 && message)
    return new HttpException({ statusCode, message }, statusCode);
  return new HttpException(
    { statusCode: 500, message: 'Internal server error' },
    500,
  );
}

/**
 * The route as it is DECLARED (`/api/patients/:id`), never the address asked for:
 * a search carries the patient's name or number in it.
 */
function where(host: ArgumentsHost): string {
  const req = host
    .switchToHttp()
    .getRequest<Request & { user?: { id?: string } }>();
  const path: unknown = req.route?.path;
  // Refused before a route was found (the body parser): its first word only.
  const area = /^\/(api\/[a-z-]+|uploads)(?=[/?]|$)/.exec(req.originalUrl);
  const route =
    typeof path === 'string' ? path : area ? `/${area[1]}/…` : '(no route)';
  return `${req.method} ${route} user=${req.user?.id ?? '-'}`;
}
