import { IsIn, IsInt, Max, Min, ValidateIf } from 'class-validator';
import { MAX_RENEW_MONTHS } from '../subscription';

export const MAX_TAKA_PER_PAYMENT = 1_000_000;

// `renew` takes `months`, `sms` takes `amount`. The amount of a renewal is the
// server's to work out: one sent with it is not read.
export class CheckoutDto {
  @IsIn(['renew', 'sms'], { message: 'Choose Renew or Buy SMS.' })
  kind!: 'renew' | 'sms';

  @ValidateIf((o: CheckoutDto) => o.kind === 'renew')
  @IsInt({ message: 'Choose how many months to renew.' })
  @Min(1, { message: 'Choose at least 1 month.' })
  @Max(MAX_RENEW_MONTHS, {
    message: `Choose at most ${MAX_RENEW_MONTHS} months.`,
  })
  months?: number;

  @ValidateIf((o: CheckoutDto) => o.kind === 'sms')
  @IsInt({ message: 'Amount must be a whole number of taka.' })
  @Min(1, { message: 'Amount must be at least 1 taka.' })
  @Max(MAX_TAKA_PER_PAYMENT, {
    message: `Amount must be at most ${MAX_TAKA_PER_PAYMENT} taka.`,
  })
  amount?: number;
}
