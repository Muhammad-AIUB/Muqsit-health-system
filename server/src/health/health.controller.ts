import {
  Controller,
  Get,
  Header,
  HttpStatus,
  Logger,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { describeError } from '../errors/safe-error';
import { PrismaService } from '../prisma/prisma.service';

const DB_ANSWER_MS = 3_000;

/**
 * GET /api/health: can this API do its work, which means: does its database
 * answer? Public, for an uptime monitor, so it says only that, and never why.
 * The why is in the log, once when the database goes and once when it is back.
 */
@Controller('health')
export class HealthController {
  private readonly log = new Logger(HealthController.name);
  private asking: Promise<unknown> | null = null;
  private down = false;

  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async check(@Res({ passthrough: true }) res: Response) {
    if (await this.databaseAnswers()) return { status: 'ok', database: 'ok' };
    res.status(HttpStatus.SERVICE_UNAVAILABLE);
    return { status: 'error', database: 'unreachable' };
  }

  private async databaseAnswers(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(Object.assign(new Error(), { code: 'NO_ANSWER_IN_3S' })),
          DB_ANSWER_MS,
        );
      });
      await Promise.race([this.ask(), late]);
      if (this.down) this.log.log('the database answers again');
      this.down = false;
      return true;
    } catch (e) {
      if (!this.down)
        this.log.error(`the database does not answer: ${describeError(e)}`);
      this.down = true;
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * One question at a time, shared by whoever asks meanwhile: on a database that
   * hangs, a question each would take the pool's connections from the doctors.
   */
  private ask(): Promise<unknown> {
    this.asking ??= this.prisma.$queryRaw`SELECT 1`.then(
      () => (this.asking = null),
      (e) => {
        this.asking = null;
        throw e;
      },
    );
    return this.asking;
  }
}
