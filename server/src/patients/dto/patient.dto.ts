import { PartialType } from '@nestjs/mapped-types';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Matches,
  Min,
  MinLength,
  ValidateNested,
  Validate,
  ValidateIf,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from 'class-validator';

// Lifetime clinical history / galleries only ever GROW and are written whole
// (the client sends the full merged array). A cap of 200 made every save for a
// long-term patient 400 once they passed it — and the client swallows that
// write, so a visit's findings silently never reached the record. The 8 MB
// body limit is the abuse bound; this only stops a pathological array.
const HISTORY_MAX = 20000;
import { Type } from 'class-transformer';

// A birth date cannot be in the future. The client already refuses one, but the
// client is not the only writer, and an unvalidated `dob` used to reach Prisma as
// `new Date(garbage)` and surface as a 500 instead of a 400.
//
// One day of grace: doctors are in Bangladesh (UTC+6) while this process may run
// UTC, so a same-day birth date must not 400 just because the clocks disagree.
// The bug this guards against writes years 70+ out; the grace costs nothing.
@ValidatorConstraint({ name: 'notFutureDate', async: false })
export class NotFutureDateConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    // Each decorator owns exactly one failure mode and passes on inputs it does
    // not own, so a malformed string yields one clear @IsISO8601 message.
    if (typeof value !== 'string' || !value) return true;
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return true;
    return d.getTime() <= Date.now() + 24 * 60 * 60 * 1000;
  }

  // apiFetch surfaces this string straight into the doctor-facing save banner
  // (client/src/lib/api.ts joins `body.message`), so it is written for a
  // clinician, not a developer reading a log.
  defaultMessage(): string {
    return 'Date of birth cannot be in the future.';
  }
}

export class CreatePatientDto {
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  name!: string;

  @IsOptional() @IsString() hospitalId?: string;
  @IsOptional() @IsString() bloodGroup?: string;
  @IsOptional()
  @IsISO8601(
    { strict: true },
    { message: 'Date of birth is not a valid date.' },
  )
  @Validate(NotFutureDateConstraint)
  dob?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(150) age?: number;
  // Calendar year the manual age was recorded (powers age auto-increment).
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1900)
  @Max(2200)
  ageAsOfYear?: number;
  @IsOptional() @IsString() sex?: string;
  @IsOptional() @IsString() ethnicity?: string;
  @IsOptional() @IsString() religion?: string;
  @IsOptional() @IsString() mobile?: string;
  @IsOptional() @IsString() nid?: string;
  @IsOptional() @IsString() spouseMobile?: string;
  @IsOptional() @IsString() relativeMobile?: string;
  @IsOptional() @IsString() relativeRelation?: string;
  @IsOptional() @IsString() district?: string;
  @IsOptional() @IsString() fullAddress?: string;
  @IsOptional() @IsString() monthlyIncome?: string;
  @IsOptional() @IsString() pictureUrl?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(2000, { each: true })
  tags?: string[];
  @IsOptional() @IsBoolean() watched?: boolean;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(HISTORY_MAX)
  @IsString({ each: true })
  @MaxLength(2000, { each: true })
  prescriptionImages?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(HISTORY_MAX)
  @IsString({ each: true })
  @MaxLength(2000, { each: true })
  reportImages?: string[];
}

export class UpdatePatientDto extends PartialType(CreatePatientDto) {
  // Health-monitoring "Start from / Upto" dates per drug — { [drug]: { sf, upto } }.
  // Chart-display override only: never rewrites drugHistory.
  // Fingerprint of the printed sheet behind the newest AUTO gallery snapshot —
  // a SHA-256 hex digest, written only alongside `prescriptionImages` by
  // "Save & print". Lets the client tell a re-save of an unchanged visit from a
  // real edit, so the same sheet is not filed into the gallery on every click.
  @IsOptional() @IsString() @MaxLength(128) lastRxImageKey?: string;
  // Small copies for the two document galleries — { [fullImageUrl]: thumbUrl }.
  // Display-only and additive: a gallery URL absent from this map falls back to
  // the full image, which is how every image stored before this reads. It rides
  // the same PATCH as `prescriptionImages` / `reportImages` and is deliberately
  // NOT in the controller's RX_LIFECYCLE set, so an assistant needs exactly the
  // `pt.info` key the images themselves already require — it must not widen it.
  @IsOptional() @IsObject() imageThumbs?: Record<string, string>;
  @IsOptional() @IsObject() hmDrugDates?: Record<
    string,
    { sf: string; upto: string }
  >;
  // Same shape, keyed by the exact chief-complaint text — { [complaint]: { sf, upto } }.
  // Chart-display override only: never rewrites any Prescription.
  @IsOptional() @IsObject() hmSymptomDates?: Record<
    string,
    { sf: string; upto: string }
  >;
  // Ticked drug names in the health-monitoring view.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(2000, { each: true })
  hmSelectedDrugs?: string[];
  // Family tree — array of { name, mobile, nid, sex, relation }.
  @IsOptional() @IsArray() @ArrayMaxSize(200) familyMembers?: Record<
    string,
    unknown
  >[];
  // Persistent investigation history — array of { date, category, test, value }.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(HISTORY_MAX)
  investigationSummary?: Record<string, unknown>[];
  // Persistent on-examination history — array of { date, text }.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(HISTORY_MAX)
  onExaminationSummary?: Record<string, unknown>[];
  // Persistent drug history — date-stamped entry strings.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(HISTORY_MAX)
  @IsString({ each: true })
  @MaxLength(2000, { each: true })
  drugHistory?: string[];
  // Saved-but-not-printed prescription editor snapshot (null clears it).
  @IsOptional() incompleteRx?: Record<string, unknown> | null;
}

// Create a NEW patient related to an EXISTING one, writing reciprocal family-tree
// links to both. `relation` is the NEW patient's role relative to the existing
// patient (X is T's <relation>) — son | daughter | spouse | father | mother |
// brother | sister. See PatientsService.linkNew for the gender-aware mapping.
// PUT /patients/:id/supervised-draft — a supervising practice's unprinted
// visit (an editor snapshot, opaque to the server), or null to take it away.
export class SupervisedDraftDto {
  @ValidateIf((o: SupervisedDraftDto) => o.data !== null)
  @IsObject()
  data!: Record<string, unknown> | null;
}

// POST /patients/:id/drug-history — lines ADDED to the patient's drug history
// ("+ Add medicine" after Save & print, 19/10/2026), appended by the server to
// whatever the record holds. Never a whole list built by a client.
export class AppendDrugHistoryDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(HISTORY_MAX)
  @IsString({ each: true })
  @MaxLength(2000, { each: true })
  entries!: string[];
}

// PATCH /patients/:id/drug-history — ONE stored medicine (a block: its line and
// the tapering lines under it) with its date and duration put right (physician's
// sheet, 07/11/2026). `replace` is the block exactly as it is stored; `replacement`
// is the same block with a new date and new durations. The service refuses
// anything else (`patients/drug-history-edit.ts`).
export class ReplaceDrugHistoryBlockDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(2000, { each: true })
  replace!: string[];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(2000, { each: true })
  replacement!: string[];
}

// ⚕️ On-examination findings of a saved visit (physician's sheets 28/10 item 7,
// 31/10 item 3: "this patient's every doctor sees it"), appended by the server
// to the patient's shared history. The author is NOT sent: the server stamps
// the name of the practice doctor the request acts for.
export class OnExaminationEntryDto {
  @IsString()
  @Matches(/^\d{2}\/\d{2}\/\d{4}$/, {
    message: 'The visit date must be dd/mm/yyyy.',
  })
  date!: string;
  @IsString() @MinLength(1) @MaxLength(2000) text!: string;
}

export class AppendOnExaminationDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => OnExaminationEntryDto)
  entries!: OnExaminationEntryDto[];
}

// ⚕️ One Disease / Surgical history entry of the shared history, named by its
// kind and its words (sheet 28/10/2026, item 7) — to take it off (softly) or
// put it back. Nothing else about the entry can be changed through this.
export class HistoryEntryRefDto {
  @IsIn(['disease', 'surgical']) kind!: 'disease' | 'surgical';
  @IsString() @MinLength(1) @MaxLength(2000) text!: string;
}

export class LinkPatientDto {
  @IsString() existingId!: string;

  @IsString() @MinLength(1) @MaxLength(160) name!: string;

  @IsString() relation!: string;

  @IsOptional() @IsString() mobile?: string;
  @IsOptional() @IsString() sex?: string;
  @IsOptional() @IsString() hospitalId?: string;
  @IsOptional()
  @IsISO8601(
    { strict: true },
    { message: 'Date of birth is not a valid date.' },
  )
  @Validate(NotFutureDateConstraint)
  dob?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(150) age?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1900)
  @Max(2200)
  ageAsOfYear?: number;
  @IsOptional() @IsString() fullAddress?: string;
}
