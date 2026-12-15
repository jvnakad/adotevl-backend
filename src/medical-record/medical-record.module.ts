import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MedicalRecord } from './medical-record.entity';
import { MedicalRecordService } from './medical-record.service';
import { MedicalRecordController } from './medical-record.controller';
import { MedicalReminder } from './medical-reminder.entity';
import { MedicalReminderService } from './medical-reminder.service';
import { Pet } from '../pet/pet.entity';

@Module({
  imports: [TypeOrmModule.forFeature([MedicalRecord, MedicalReminder, Pet])],
  controllers: [MedicalRecordController],
  // NotificationModule é global
  providers: [MedicalRecordService, MedicalReminderService],
  exports: [MedicalRecordService],
})
export class MedicalRecordModule {}
