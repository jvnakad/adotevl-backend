import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn, CreateDateColumn, Index } from 'typeorm';
import { MedicalRecord } from './medical-record.entity';

/**
 * Lembrete do sino já enviado (só insert). Garante um aviso por registro, próxima data e etapa (30 ou 7 dias),
 * mesmo com mais de uma instância da API ou a rotina rodando várias vezes no dia. Mudou a próxima data: etapas novas.
 */
@Entity('medical_reminders')
@Index('UQ_medical_reminders_record_date_stage', ['medicalRecordId', 'nextDate', 'daysBefore'], { unique: true })
export class MedicalReminder {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => MedicalRecord, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'medical_record_id' })
  medicalRecord: MedicalRecord;

  @Column({ name: 'medical_record_id', type: 'uuid' })
  medicalRecordId: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @Column({ name: 'next_date', type: 'date' })
  nextDate: string;

  /** Etapa: 30 ou 7 dias antes */
  @Column({ name: 'days_before', type: 'smallint' })
  daysBefore: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
