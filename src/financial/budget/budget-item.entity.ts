import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn, CreateDateColumn, UpdateDateColumn, Index, Check } from 'typeorm';
import { Organization } from '../../organization/organization.entity';
import { FinancialBudgetCategory } from './budget-category.entity';
import { dateColumnTransformer } from '../../volunteer-schedule/schedule-time';

/**
 * Gasto previsto do mês (uma linha da planilha). Marcar como pago só marca: não gera saída em Lançamentos.
 * `recurring` = conta fixa: aparece sozinha no mês seguinte, com o mesmo valor, ainda não paga.
 */
@Entity('financial_budget_items')
@Index('IDX_financial_budget_items_org_month', ['organizationId', 'month'])
// Uma cópia por item de origem: abrir o mês duas vezes (ou em paralelo) não duplica as contas fixas
@Index('UQ_financial_budget_items_recurring_source', ['recurringSourceId'], { unique: true, where: '"recurring_source_id" IS NOT NULL' })
@Check('CHK_financial_budget_items_month', `"month" ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'`)
@Check('CHK_financial_budget_items_amount_positive', `"amount" > 0`)
@Check('CHK_financial_budget_items_description_not_blank', `btrim("description") <> ''`)
export class FinancialBudgetItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Organization, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_financial_budget_items_organization' })
  organization: Organization;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  /** 'AAAA-MM' */
  @Column({ type: 'varchar', length: 7 })
  month: string;

  @Column({ type: 'varchar', length: 120 })
  description: string;

  @ManyToOne(() => FinancialBudgetCategory, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'category_id', foreignKeyConstraintName: 'FK_financial_budget_items_category' })
  category: FinancialBudgetCategory | null;

  @Column({ name: 'category_id', type: 'uuid', nullable: true })
  categoryId: string | null;

  @Column({ type: 'decimal', precision: 10, scale: 2 })
  amount: string;

  /** Vencimento ('YYYY-MM-DD'), opcional */
  @Column({ name: 'due_date', type: 'date', nullable: true, transformer: dateColumnTransformer })
  dueDate: string | null;

  @Column({ name: 'is_paid', default: false })
  isPaid: boolean;

  @Column({ name: 'paid_at', type: 'timestamptz', nullable: true })
  paidAt: Date | null;

  @Column({ name: 'paid_by', type: 'uuid', nullable: true })
  paidBy: string | null;

  /** Conta fixa: repete no mês seguinte */
  @Column({ default: false })
  recurring: boolean;

  /** Item do mês anterior de onde esta conta fixa foi copiada */
  @Column({ name: 'recurring_source_id', type: 'uuid', nullable: true })
  recurringSourceId: string | null;

  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy: string | null;

  @Column({ name: 'updated_by', type: 'uuid', nullable: true })
  updatedBy: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
