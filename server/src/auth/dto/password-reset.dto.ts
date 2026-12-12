import { IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { PASSWORD_MESSAGE, PASSWORD_RULE } from './register.dto';

export class ForgotPasswordDto {
  // Email address OR 11-digit mobile number, as at sign-in.
  @IsString()
  @MinLength(1, { message: 'Email or phone is required' })
  @MaxLength(200)
  identifier!: string;
}

export class ResetPasswordDto extends ForgotPasswordDto {
  @Matches(/^\d{6}$/, { message: 'The code must be 6 digits' })
  otp!: string;

  @IsString()
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE })
  password!: string;
}
