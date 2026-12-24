import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

// Admin → account settings: the two switches of Profile settings, the "Free"
// mark, the monthly fee and the day the subscription ends. Any of them; a field that is not sent is left as it is.
export class DoctorSettingsDto {
  // This practice works on its own patients only (no opening another doctor's
  // patient by the patient's code, and none of its patients opened that way).
  @IsOptional()
  @IsBoolean()
  isolated?: boolean;

  // The practice's screens and printed prescriptions leave the MHS mark off.
  @IsOptional()
  @IsBoolean()
  hideMhsLogo?: boolean;

  // No monthly subscription is asked of this doctor, in whichever tier they are.
  @IsOptional()
  @IsBoolean()
  freeAccess?: boolean;

  // Taka a month (owner, 11/12/2026 sheet); null = not set. Kept while Free.
  @IsOptional()
  @IsInt({ message: 'The monthly fee must be a whole number of taka.' })
  @Min(1, { message: 'The monthly fee must be at least 1 taka.' })
  @Max(1_000_000, { message: 'The monthly fee must be at most 1000000 taka.' })
  monthlyFee?: number | null;

  // The last day of the subscription, yyyy-mm-dd (a real day: checked in the
  // service); null = none recorded, and the account is never turned off.
  @IsOptional()
  @IsString()
  subscriptionEndsOn?: string | null;
}

// (The Point system's body has no DTO on purpose: `PUT /admin/users/:id/point-scores`
// reads `@Body('scores')` raw and `point-system.ts#checkScores` judges the whole
// value — class-transformer crashes (500) on a nested object with a `constructor`
// key, and would silently drop `constructor` / `__proto__` keys instead of refusing.)
