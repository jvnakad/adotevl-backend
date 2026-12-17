import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { normalizeDisplayName, normalizeName } from '../../common/normalize-name';
import { FinancialBudgetCategory } from './budget-category.entity';
import { FinancialBudgetItem } from './budget-item.entity';
import { DEFAULT_BUDGET_CATEGORIES, fromCents, toCents } from './budget-month';
import { CreateBudgetItemDto, UpdateBudgetItemDto } from './dto/budget.dto';

const ITEM_NOT_FOUND = 'Item da planilha não encontrado.';
const CATEGORY_NOT_FOUND = 'Categoria não encontrada.';
const CATEGORY_UNAVAILABLE = 'Essa categoria não está mais disponível, escolha outra.';
const CATEGORY_DUPLICATE = 'Já existe uma categoria com esse nome.';
const CATEGORY_UNIQUE_INDEX = 'UQ_financial_budget_categories_org_name_active';

/** Meses de 'AAAA-MM' até 'AAAA-MM' (para levar o vencimento da conta fixa ao mês novo). */
const monthsBetween = (from: string, to: string) => {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  return (ty - fy) * 12 + (tm - fm);
};

type ItemRow = FinancialBudgetItem & { categoryName: string | null; categoryIsActive: boolean | null };

/** Nome duplicado gravado em paralelo (índice único) vira o mesmo 409 da checagem prévia. */
function duplicateCategory(error: unknown) {
  const driverError = (error as { driverError?: { code?: string; constraint?: string } })?.driverError;
  return driverError?.code === '23505' && driverError.constraint === CATEGORY_UNIQUE_INDEX ? new ConflictException(CATEGORY_DUPLICATE) : null;
}

/**
 * Planilha de gastos previstos do mês (aba Financeiro). Tudo no escopo da organização do usuário; de outra = 404.
 * Marcar como pago só marca. Contas fixas são copiadas na primeira abertura de cada mês (`openMonth`).
 */
@Injectable()
export class BudgetService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  // ---- Mês ----

  /** Itens do mês com totais. Abre o mês na primeira vez (copia as contas fixas). */
  async findMonth(month: string, organizationId: string, userId: string) {
    await this.ensureDefaultCategories(organizationId);
    await this.openMonth(month, organizationId, userId);
    const rows = await this.dataSource.getRepository(FinancialBudgetItem).find({
      where: { organizationId, month, isActive: true },
      // Categoria desativada continua aparecendo nos itens que já a usam
      relations: { category: true },
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    const items = rows.map((row) => this.toItem(this.withCategory(row)));
    return { month, items, totals: this.totals(items), byCategory: this.byCategory(items) };
  }

  /**
   * Primeira abertura do mês: grava a marca e copia as contas fixas ativas do último mês aberto antes dele
   * (mesmo valor e categoria, não pagas). Mês já aberto não muda. Transação: sem cópia, sem marca.
   */
  async openMonth(month: string, organizationId: string, userId: string | null) {
    await this.dataSource.transaction(async (manager) => {
      const opened = await manager.query(
        `INSERT INTO financial_budget_months (organization_id, month, opened_by) VALUES ($1, $2, $3)
         ON CONFLICT (organization_id, month) DO NOTHING RETURNING id`,
        [organizationId, month, userId],
      );
      if (!opened.length) return;
      const [source] = await manager.query(
        `SELECT month FROM financial_budget_months WHERE organization_id = $1 AND month < $2 ORDER BY month DESC LIMIT 1`,
        [organizationId, month],
      );
      if (!source) return;
      await manager.query(
        // created_at em sequência (1 µs entre cada) para o mês novo manter a ordem das linhas do mês de origem
        // Vencimento anda os mesmos meses (dia 31 em mês mais curto vira o último dia, regra do Postgres)
        `INSERT INTO financial_budget_items (organization_id, month, description, category_id, amount, due_date, recurring, recurring_source_id, created_by, updated_by, created_at)
         SELECT organization_id, $3, description, category_id, amount, (due_date + make_interval(months => $5::int))::date, true, id, $4, $4,
                now() + (row_number() OVER (ORDER BY created_at, id)) * interval '1 microsecond'
           FROM financial_budget_items
          WHERE organization_id = $1 AND month = $2 AND recurring = true AND is_active = true
         ON CONFLICT DO NOTHING`,
        [organizationId, source.month, month, userId, monthsBetween(source.month, month)],
      );
    });
  }

  // ---- Itens ----

  async createItem(dto: CreateBudgetItemDto, organizationId: string, userId: string) {
    const categoryId = dto.categoryId ? (await this.activeCategory(dto.categoryId, organizationId)).id : null;
    // Garante a marca do mês antes: um item criado num mês nunca aberto não impede a cópia das contas fixas
    await this.openMonth(dto.month, organizationId, userId);
    const repository = this.dataSource.getRepository(FinancialBudgetItem);
    const saved = await repository.save(
      repository.create({
        organizationId,
        month: dto.month,
        description: normalizeDisplayName(dto.description),
        categoryId,
        amount: dto.amount.toFixed(2),
        dueDate: dto.dueDate ?? null,
        recurring: dto.recurring ?? false,
        createdBy: userId,
        updatedBy: userId,
      }),
    );
    return this.findItem(saved.id, organizationId);
  }

  async updateItem(id: string, dto: UpdateBudgetItemDto, organizationId: string, userId: string) {
    const item = await this.dataSource.getRepository(FinancialBudgetItem).findOne({ where: { id, organizationId, isActive: true } });
    if (!item) throw new NotFoundException(ITEM_NOT_FOUND);
    const changes: Partial<FinancialBudgetItem> = { updatedBy: userId };
    if (dto.description !== undefined) changes.description = normalizeDisplayName(dto.description);
    if (dto.amount !== undefined) changes.amount = dto.amount.toFixed(2);
    if (dto.recurring !== undefined) changes.recurring = dto.recurring;
    if (dto.dueDate !== undefined) changes.dueDate = dto.dueDate;
    if (dto.categoryId !== undefined) {
      // Manter a categoria que já está no item vale mesmo se ela foi desativada depois
      changes.categoryId = dto.categoryId === null || dto.categoryId === item.categoryId ? dto.categoryId : (await this.activeCategory(dto.categoryId, organizationId)).id;
    }
    if (dto.isPaid !== undefined && dto.isPaid !== item.isPaid) {
      Object.assign(changes, dto.isPaid ? { isPaid: true, paidAt: new Date(), paidBy: userId } : { isPaid: false, paidAt: null, paidBy: null });
    }
    await this.dataSource.getRepository(FinancialBudgetItem).update({ id, organizationId }, changes);
    return this.findItem(id, organizationId);
  }

  async removeItem(id: string, organizationId: string, userId: string) {
    const result = await this.dataSource.getRepository(FinancialBudgetItem).update({ id, organizationId, isActive: true }, { isActive: false, updatedBy: userId });
    if (!result.affected) throw new NotFoundException(ITEM_NOT_FOUND);
    return { message: 'Item removido com sucesso.' };
  }

  private async findItem(id: string, organizationId: string) {
    const item = await this.dataSource.getRepository(FinancialBudgetItem).findOne({ where: { id, organizationId, isActive: true }, relations: { category: true } });
    if (!item) throw new NotFoundException(ITEM_NOT_FOUND);
    return this.toItem(this.withCategory(item));
  }

  // ---- Categorias ----

  /** Categorias ativas (A→Z). Organização que nunca teve nenhuma começa com as da planilha antiga. */
  async findCategories(organizationId: string) {
    await this.ensureDefaultCategories(organizationId);
    const categories = await this.dataSource.getRepository(FinancialBudgetCategory).find({ where: { organizationId, isActive: true } });
    return categories.sort((a, b) => a.nameNormalized.localeCompare(b.nameNormalized)).map((category) => ({ id: category.id, name: category.name }));
  }

  async createCategory(rawName: string, organizationId: string, userId: string) {
    const name = normalizeDisplayName(rawName);
    const nameNormalized = normalizeName(name);
    const repository = this.dataSource.getRepository(FinancialBudgetCategory);
    if (await repository.findOne({ where: { organizationId, nameNormalized, isActive: true }, select: { id: true } })) throw new ConflictException(CATEGORY_DUPLICATE);
    try {
      const saved = await repository.save(repository.create({ organizationId, name, nameNormalized, createdBy: userId, updatedBy: userId }));
      return { id: saved.id, name: saved.name };
    } catch (error) {
      throw duplicateCategory(error) ?? error;
    }
  }

  async renameCategory(id: string, rawName: string, organizationId: string, userId: string) {
    const repository = this.dataSource.getRepository(FinancialBudgetCategory);
    const category = await repository.findOne({ where: { id, organizationId, isActive: true } });
    if (!category) throw new NotFoundException(CATEGORY_NOT_FOUND);
    const name = normalizeDisplayName(rawName);
    const nameNormalized = normalizeName(name);
    const clash = await repository.findOne({ where: { organizationId, nameNormalized, isActive: true }, select: { id: true } });
    if (clash && clash.id !== id) throw new ConflictException(CATEGORY_DUPLICATE);
    try {
      await repository.update({ id, organizationId }, { name, nameNormalized, updatedBy: userId });
    } catch (error) {
      throw duplicateCategory(error) ?? error;
    }
    return { id, name };
  }

  /** Desativa a categoria: os itens que já a usam continuam mostrando o nome; itens novos não podem escolhê-la. */
  async removeCategory(id: string, organizationId: string, userId: string) {
    const result = await this.dataSource
      .getRepository(FinancialBudgetCategory)
      .update({ id, organizationId, isActive: true }, { isActive: false, updatedBy: userId });
    if (!result.affected) throw new NotFoundException(CATEGORY_NOT_FOUND);
    return { message: 'Categoria removida com sucesso.' };
  }

  /** Só na primeira vez (nenhuma categoria, nem desativada): cria as padrão. Paralelo não duplica (índice único). */
  async ensureDefaultCategories(organizationId: string, manager: EntityManager = this.dataSource.manager) {
    const [{ count }] = await manager.query(`SELECT count(*)::int AS count FROM financial_budget_categories WHERE organization_id = $1`, [organizationId]);
    if (count > 0) return;
    for (const name of DEFAULT_BUDGET_CATEGORIES) {
      await manager.query(
        `INSERT INTO financial_budget_categories (organization_id, name, name_normalized) VALUES ($1, $2, $3)
         ON CONFLICT (organization_id, name_normalized) WHERE is_active = true DO NOTHING`,
        [organizationId, name, normalizeName(name)],
      );
    }
  }

  private async activeCategory(id: string, organizationId: string) {
    const category = await this.dataSource.getRepository(FinancialBudgetCategory).findOne({ where: { id, organizationId }, select: { id: true, isActive: true } });
    if (!category) throw new NotFoundException(CATEGORY_NOT_FOUND);
    if (!category.isActive) throw new BadRequestException(CATEGORY_UNAVAILABLE);
    return category;
  }

  // ---- Resposta ----

  private withCategory(item: FinancialBudgetItem): ItemRow {
    return Object.assign(item, { categoryName: item.category?.name ?? null, categoryIsActive: item.category?.isActive ?? null });
  }

  toItem(row: ItemRow) {
    return {
      id: row.id,
      month: row.month,
      description: row.description,
      amount: fromCents(toCents(row.amount)),
      dueDate: row.dueDate ?? null,
      category: row.categoryId ? { id: row.categoryId, name: row.categoryName, isActive: row.categoryIsActive !== false } : null,
      isPaid: row.isPaid,
      paidAt: row.paidAt,
      recurring: row.recurring,
      createdAt: row.createdAt,
    };
  }

  /** Previsto, pago e o que falta pagar (somados em centavos). */
  totals(items: { amount: number; isPaid: boolean }[]) {
    const planned = items.reduce((sum, item) => sum + toCents(item.amount), 0);
    const paid = items.filter((item) => item.isPaid).reduce((sum, item) => sum + toCents(item.amount), 0);
    return { planned: fromCents(planned), paid: fromCents(paid), pending: fromCents(planned - paid), count: items.length, paidCount: items.filter((item) => item.isPaid).length };
  }

  /** Total por categoria, na ordem da maior para a menor; "Sem categoria" com id null. */
  byCategory(items: ReturnType<BudgetService['toItem']>[]) {
    const groups = new Map<string | null, { categoryId: string | null; name: string; planned: number; paid: number }>();
    for (const item of items) {
      const key = item.category?.id ?? null;
      const group = groups.get(key) ?? { categoryId: key, name: item.category?.name ?? 'Sem categoria', planned: 0, paid: 0 };
      group.planned += toCents(item.amount);
      if (item.isPaid) group.paid += toCents(item.amount);
      groups.set(key, group);
    }
    return [...groups.values()]
      .sort((a, b) => b.planned - a.planned || a.name.localeCompare(b.name))
      .map((group) => ({ ...group, planned: fromCents(group.planned), paid: fromCents(group.paid) }));
  }
}
