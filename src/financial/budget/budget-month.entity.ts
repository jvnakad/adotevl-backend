import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn, CreateDateColumn, Index } from 'typeorm';
import { Organization } from '../../organization/organization.entity';

/**
 * Mês da planilha já aberto (só insert). Na primeira abertura as contas fixas do último mês aberto antes dele
 * são copiadas; depois disso o mês é só dos itens que a equipe mantém.
 */
@Entity('financial_budget_months')
@Index('UQ_financial_budget_months_org_month', ['organizationId', 'month'], { unique: true })
export class FinancialBudgetMonth {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Organization, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_financial_budget_months_organization' })
  organization: Organization;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  /** 'AAAA-MM' */
  @Column({ type: 'varchar', length: 7 })
  month: string;

  @Column({ name: 'opened_by', type: 'uuid', nullable: true })
  openedBy: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
