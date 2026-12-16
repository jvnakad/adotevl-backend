import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn, UpdateDateColumn, Unique } from 'typeorm';
import { Organization } from '../organization/organization.entity';

/**
 * Funcionamento do abrigo num dia da semana, editável pela equipe (Agenda: Editar).
 * Sem linha = horário padrão (`DEFAULT_SCHEDULE_HOURS`); a primeira edição grava os 7 dias.
 */
@Entity('schedule_hours')
@Unique(['organizationId', 'weekday'])
export class ScheduleHours {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Organization, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id' })
  organization: Organization;

  @Column({ name: 'organization_id' })
  organizationId: string;

  /** 0 = domingo ... 6 = sábado (mesma conta do `getUTCDay`) */
  @Column({ type: 'smallint' })
  weekday: number;

  /** false = abrigo fechado: ninguém marca nesse dia da semana */
  @Column({ name: 'is_open', default: true })
  isOpen: boolean;

  @Column({ name: 'open_time', type: 'varchar', length: 5 })
  open: string;

  @Column({ name: 'close_time', type: 'varchar', length: 5 })
  close: string;

  @Column({ name: 'updated_by', nullable: true })
  updatedBy: string;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
