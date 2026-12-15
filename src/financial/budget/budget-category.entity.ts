import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn, CreateDateColumn, UpdateDateColumn, Index, Check } from 'typeorm';
import { Organization } from '../../organization/organization.entity';

/** Categoria da planilha de gastos previstos (Funcionamento do abrigo, Hotel...). Editável pela equipe do Financeiro. */
@Entity('financial_budget_categories')
@Index('UQ_financial_budget_categories_org_name_active', ['organizationId', 'nameNormalized'], { unique: true, where: '"is_active" = true' })
@Check('CHK_financial_budget_categories_name_not_blank', `btrim("name") <> '' AND "name_normalized" <> ''`)
export class FinancialBudgetCategory {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  // CASCADE: a planilha não sobrevive à organização apagada fisicamente
  @ManyToOne(() => Organization, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_financial_budget_categories_organization' })
  organization: Organization;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @Column({ type: 'varchar', length: 60 })
  name: string;

  /** Sem acento e em minúsculas: unicidade entre as ativas */
  @Column({ name: 'name_normalized', type: 'varchar', length: 60 })
  nameNormalized: string;

  /** Soft delete: itens antigos continuam mostrando a categoria */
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
