import { Module } from '@nestjs/common';
import { PatientsController } from './patients.controller';
import { PatientsService } from './patients.service';
import { PatientViewsService } from './patient-views.service';
import { WorkstationsModule } from '../workstations/workstations.module';

@Module({
  imports: [WorkstationsModule],
  controllers: [PatientsController],
  providers: [PatientsService, PatientViewsService],
  exports: [PatientsService],
})
export class PatientsModule {}
