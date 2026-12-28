import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { createHash } from 'crypto';

export const LOGIN_WINDOW_MS = 15 * 60_000;
export const MAX_TRIES = 10;
// Above this many keys the expired ones are swept, so made-up identifiers sent
// for days cannot fill the memory.
const SWEEP_ABOVE = 5_000;

// Wrong passwords counted per ACCOUNT, whatever address they come from. The
// throttler counts per address (5 a minute), so guesses spread over many
// addresses met no limit at all.
//
// 10 tries in 15 minutes; the next is refused until the oldest is 15 minutes old.
// A refused try is not counted, so knocking on a locked account never makes the
// lock longer. A right password, or a password reset, clears it.
//
// Kept in this process's memory, like the throttler: the API is one process, a
// restart only forgets the last 15 minutes, and signing in never depends on a
// table that may not be there. Sessions already open are not touched by a lock.
@Injectable()
export class LoginLock {
  private readonly tries = new Map<string, number[]>();

  static accountKey(userId: string, knownAddress: boolean): string {
    return `${knownAddress ? 'known' : 'other'}:${userId}`;
  }

  // Hashed, so what was typed (an address, a number) is not kept as typed.
  static unknownKey(identifier: string): string {
    const typed = identifier.trim().toLowerCase();
    return `none:${createHash('sha256').update(typed).digest('hex')}`;
  }

  /** Counts one try, or throws 429 when there are none left. */
  claim(key: string, now = Date.now()): void {
    if (this.tries.size > SWEEP_ABOVE) this.sweep(now);
    const recent = this.recent(key, now);
    if (recent.length >= MAX_TRIES) {
      const minutes = Math.max(
        1,
        Math.ceil((recent[0] + LOGIN_WINDOW_MS - now) / 60_000),
      );
      throw new HttpException(
        {
          message: `Too many wrong passwords. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}, or reset your password.`,
          code: 'LOGIN_LOCKED',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.tries.set(key, [...recent, now]);
  }

  clear(key: string): void {
    this.tries.delete(key);
  }

  clearAccount(userId: string): void {
    this.clear(LoginLock.accountKey(userId, true));
    this.clear(LoginLock.accountKey(userId, false));
  }

  private recent(key: string, now: number): number[] {
    return (this.tries.get(key) ?? []).filter((t) => now - t < LOGIN_WINDOW_MS);
  }

  private sweep(now: number): void {
    for (const key of this.tries.keys())
      if (this.recent(key, now).length === 0) this.tries.delete(key);
  }
}
