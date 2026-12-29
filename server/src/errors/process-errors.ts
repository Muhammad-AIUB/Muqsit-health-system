import { Logger } from '@nestjs/common';
import { describeError, framesOf } from './safe-error';

/**
 * An error outside any request (a background job, a promise nobody awaited)
 * ends the process, as Node does by itself, and pm2 starts it again. Node would
 * print the message, though, which can hold a patient's data (safe-error.ts).
 * A rejected promise arrives here too, as an uncaught exception.
 */
export function logFatalErrors(): void {
  process.on('uncaughtException', (e) => {
    new Logger('ProcessFailed').error(
      `the API stops: ${describeError(e)}`,
      framesOf(e),
    );
    process.exit(1);
  });
}
