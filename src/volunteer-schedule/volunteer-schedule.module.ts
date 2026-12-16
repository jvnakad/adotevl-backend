import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { VolunteerShift } from './volunteer-shift.entity';
import { ScheduleLock } from './schedule-lock.entity';
import { ScheduleAccessCode } from './schedule-access-code.entity';
import { ScheduleInstitution } from './schedule-institution.entity';
import { User } from '../user/user.entity';
import { VolunteerScheduleService } from './volunteer-schedule.service';
import { ScheduleAccessService } from './schedule-access.service';
import { VolunteerScheduleController } from './volunteer-schedule.controller';
import { PublicScheduleController } from './public-schedule.controller';
import { ScheduleInstitutionService } from './schedule-institution.service';
import { ScheduleInstitutionController } from './schedule-institution.controller';
import { ScheduleRealtimeService } from './schedule-realtime.service';
import { ScheduleNotifier } from './schedule-notifier.service';
import { ScheduleHours } from './schedule-hours.entity';
import { ScheduleHoursService } from './schedule-hours.service';

// AccessModule e ThrottlerModule (UserModule) são globais
@Module({
  imports: [TypeOrmModule.forFeature([VolunteerShift, ScheduleLock, ScheduleAccessCode, ScheduleInstitution, ScheduleHours, User])],
  controllers: [VolunteerScheduleController, ScheduleInstitutionController, PublicScheduleController],
  providers: [VolunteerScheduleService, ScheduleAccessService, ScheduleInstitutionService, ScheduleRealtimeService, ScheduleNotifier, ScheduleHoursService],
})
export class VolunteerScheduleModule {}
