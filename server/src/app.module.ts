import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AllExceptionsFilter } from './errors/all-exceptions.filter';
import { HealthModule } from './health/health.module';
import { PrismaModule } from './prisma/prisma.module';
import { UsersModule } from './users/users.module';
import { MailModule } from './mail/mail.module';
import { AuthModule } from './auth/auth.module';
import { UploadModule } from './uploads/upload.module';
import { AdminModule } from './admin/admin.module';
import { PatientsModule } from './patients/patients.module';
import { PrescriptionsModule } from './prescriptions/prescriptions.module';
import { OpdModule } from './opd/opd.module';
import { ChambersModule } from './chambers/chambers.module';
import { IpdModule } from './ipd/ipd.module';
import { ResearchModule } from './research/research.module';
import { AssistantsModule } from './assistants/assistants.module';
import { WardsModule } from './wards/wards.module';
import { PrescriptionLayoutModule } from './prescription-layout/prescription-layout.module';
import { PrescriptionDraftModule } from './prescription-draft/prescription-draft.module';
import { TemplatesModule } from './templates/templates.module';
import { ActivityModule } from './activity/activity.module';
import { MedicinesModule } from './medicines/medicines.module';
import { RxHabitsModule } from './rx-habits/rx-habits.module';
import { DoctorPhrasesModule } from './doctor-phrases/doctor-phrases.module';
import { DrugAdviceModule } from './drug-advice/drug-advice.module';
import { PatientNotesModule } from './patient-notes/patient-notes.module';
import { PatientFilesModule } from './patient-files/patient-files.module';
import { PatientDrugSafetyModule } from './patient-drug-safety/patient-drug-safety.module';
import { RevisionNotesModule } from './revision-notes/revision-notes.module';
import { WorkstationsModule } from './workstations/workstations.module';
import { PatientChatModule } from './patient-chat/patient-chat.module';
import { MirrorModule } from './mirror/mirror.module';
import { SmsModule } from './sms/sms.module';
import { PaymentsModule } from './payments/payments.module';
import { StatisticsModule } from './statistics/statistics.module';
import { PatientAccessModule } from './patient-access/patient-access.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    // Global baseline of 100 req/min/IP. Auth endpoints layer tighter
    // per-route limits on top of this (see @Throttle in AuthController).
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]),
    PrismaModule,
    HealthModule,
    UsersModule,
    MailModule,
    AuthModule,
    UploadModule,
    AdminModule,
    PatientsModule,
    PrescriptionsModule,
    OpdModule,
    ChambersModule,
    IpdModule,
    ResearchModule,
    AssistantsModule,
    WardsModule,
    PrescriptionLayoutModule,
    PrescriptionDraftModule,
    TemplatesModule,
    ActivityModule,
    MedicinesModule,
    RxHabitsModule,
    DoctorPhrasesModule,
    DrugAdviceModule,
    PatientNotesModule,
    PatientFilesModule,
    PatientDrugSafetyModule,
    RevisionNotesModule,
    WorkstationsModule,
    PatientChatModule,
    MirrorModule,
    SmsModule,
    PaymentsModule,
    StatisticsModule,
    PatientAccessModule,
  ],
  controllers: [],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
