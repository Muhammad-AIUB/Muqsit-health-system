// The server's rule (auth/dto/register.dto.ts PASSWORD_RULE): sign-up and the
// password reset both hold a new password to it.
export const PASSWORD_RE = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;
