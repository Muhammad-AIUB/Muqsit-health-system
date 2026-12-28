import { HttpException } from '@nestjs/common';
import { LOGIN_WINDOW_MS, LoginLock, MAX_TRIES } from './login-lock';

const T0 = 1_800_000_000_000;
const spend = (lock: LoginLock, key: string, n = MAX_TRIES) => {
  for (let i = 0; i < n; i++) lock.claim(key, T0);
};

describe('LoginLock', () => {
  it('refuses the try after the last one with 429, and says how long', () => {
    const lock = new LoginLock();
    spend(lock, 'a');
    try {
      lock.claim('a', T0 + 60_000);
      throw new Error('was not refused');
    } catch (e) {
      expect(e).toBeInstanceOf(HttpException);
      expect((e as HttpException).getStatus()).toBe(429);
      expect((e as HttpException).getResponse()).toMatchObject({
        code: 'LOGIN_LOCKED',
        message: expect.stringContaining('14 minutes'),
      });
    }
  });

  it('opens again after the window, however often it was knocked on meanwhile', () => {
    const lock = new LoginLock();
    spend(lock, 'a');
    for (let i = 1; i < 50; i++)
      expect(() => lock.claim('a', T0 + i * 1000)).toThrow();
    expect(() => lock.claim('a', T0 + LOGIN_WINDOW_MS)).not.toThrow();
  });

  it('a stranger’s guesses do not lock the address the doctor always uses', () => {
    const lock = new LoginLock();
    spend(lock, LoginLock.accountKey('u1', false));
    expect(() => lock.claim(LoginLock.accountKey('u1', false), T0)).toThrow();
    expect(() =>
      lock.claim(LoginLock.accountKey('u1', true), T0),
    ).not.toThrow();
  });

  it('clearAccount opens both counts of that account and no other', () => {
    const lock = new LoginLock();
    const keys = [
      LoginLock.accountKey('u1', false),
      LoginLock.accountKey('u1', true),
      LoginLock.accountKey('u2', false),
    ];
    keys.forEach((k) => spend(lock, k));
    lock.clearAccount('u1');
    expect(() => lock.claim(keys[0], T0)).not.toThrow();
    expect(() => lock.claim(keys[1], T0)).not.toThrow();
    expect(() => lock.claim(keys[2], T0)).toThrow();
  });
});
