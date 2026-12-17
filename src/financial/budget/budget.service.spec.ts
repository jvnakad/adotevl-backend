import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { createMockRepository, MockRepository } from '../../testing/mock-repository';
import { BudgetService } from './budget.service';
import { FinancialBudgetCategory } from './budget-category.entity';
import { FinancialBudgetItem } from './budget-item.entity';
import { CreateBudgetItemDto, BudgetMonthQueryDto } from './dto/budget.dto';

describe('BudgetService', () => {
  let items: MockRepository;
  let categories: MockRepository;
  let query: jest.Mock;
  let service: BudgetService;

  beforeEach(() => {
    items = createMockRepository();
    categories = createMockRepository();
    query = jest.fn(async (..._args: unknown[]): Promise<any[]> => []);
    const dataSource = {
      getRepository: (entity: unknown) => (entity === FinancialBudgetItem ? items : categories),
      transaction: async (work: (manager: { query: jest.Mock }) => Promise<unknown>) => work({ query }),
      manager: { query },
    };
    service = new BudgetService(dataSource as any);
  });

  describe('totais', () => {
    it('soma previsto, pago e o que falta em centavos (sem erro de float)', () => {
      const totals = service.totals([
        { amount: 0.1, isPaid: true },
        { amount: 0.2, isPaid: false },
        { amount: 299.44, isPaid: true },
      ]);

      expect(totals).toEqual({ planned: 299.74, paid: 299.54, pending: 0.2, count: 3, paidCount: 2 });
    });

    it('agrupa por categoria, maior primeiro, com "Sem categoria"', () => {
      const item = (amount: number, isPaid: boolean, category: { id: string; name: string } | null) => ({ amount, isPaid, category }) as any;
      const groups = service.byCategory([
        item(299.44, true, { id: 'c1', name: 'Funcionamento do abrigo' }),
        item(150, false, { id: 'c1', name: 'Funcionamento do abrigo' }),
        item(1250, false, { id: 'c2', name: 'Hotel' }),
        item(10, true, null),
      ]);

      expect(groups).toEqual([
        { categoryId: 'c2', name: 'Hotel', planned: 1250, paid: 0 },
        { categoryId: 'c1', name: 'Funcionamento do abrigo', planned: 449.44, paid: 299.44 },
        { categoryId: null, name: 'Sem categoria', planned: 10, paid: 10 },
      ]);
    });
  });

  describe('abrir o mês', () => {
    it('mês já aberto: não copia nada', async () => {
      query.mockResolvedValueOnce([]);

      await service.openMonth('2026-12', 'org-1', 'u1');

      expect(query).toHaveBeenCalledTimes(1);
    });

    it('primeira abertura sem mês anterior: só marca', async () => {
      query.mockResolvedValueOnce([{ id: 'm1' }]).mockResolvedValueOnce([]);

      await service.openMonth('2026-12', 'org-1', 'u1');

      expect(query).toHaveBeenCalledTimes(2);
    });

    it('primeira abertura copia as contas fixas do último mês aberto antes dele', async () => {
      query.mockResolvedValueOnce([{ id: 'm1' }]).mockResolvedValueOnce([{ month: '2026-10' }]).mockResolvedValueOnce([]);

      await service.openMonth('2026-12', 'org-1', 'u1');

      const [sql, params] = query.mock.calls[2];
      expect(sql).toMatch(/recurring = true AND is_active = true/);
      expect(sql).toMatch(/ON CONFLICT DO NOTHING/);
      expect(sql).toMatch(/due_date \+ make_interval\(months => \$5::int\)/);
      expect(params).toEqual(['org-1', '2026-10', '2026-12', 'u1', 2]);
    });
  });

  describe('itens', () => {
    it('criar com categoria desativada: 400', async () => {
      categories.findOne.mockResolvedValue({ id: 'c1', isActive: false });

      await expect(service.createItem({ month: '2026-12', description: 'Copel', categoryId: 'c1', amount: 10 } as any, 'org-1', 'u1')).rejects.toThrow(BadRequestException);
      expect(items.save).not.toHaveBeenCalled();
    });

    it('criar com categoria de outra organização: 404', async () => {
      categories.findOne.mockResolvedValue(null);

      await expect(service.createItem({ month: '2026-12', description: 'Copel', categoryId: 'c9', amount: 10 } as any, 'org-1', 'u1')).rejects.toThrow(NotFoundException);
      expect(categories.findOne).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'c9', organizationId: 'org-1' } }));
    });

    it('criar grava descrição limpa, valor com 2 casas e abre o mês', async () => {
      items.save.mockImplementation(async (data) => ({ ...data, id: 'i1' }));
      items.findOne.mockResolvedValue({ id: 'i1', month: '2026-12', description: 'Copel', amount: '299.40', isPaid: false, recurring: true, categoryId: null, category: null });

      const result = await service.createItem({ month: '2026-12', description: '  Copel   luz ', amount: 299.4, recurring: true } as any, 'org-1', 'u1');

      expect(items.save).toHaveBeenCalledWith(expect.objectContaining({ organizationId: 'org-1', description: 'Copel luz', amount: '299.40', recurring: true, categoryId: null, dueDate: null }));
      expect(query.mock.calls[0][0]).toMatch(/INSERT INTO financial_budget_months/);
      expect(result).toMatchObject({ id: 'i1', amount: 299.4, category: null });
    });

    it('vencimento: grava, troca e tira (null)', async () => {
      items.findOne.mockResolvedValue({ id: 'i1', isPaid: false, categoryId: null, dueDate: '2026-12-10' });

      await service.updateItem('i1', { dueDate: '2026-12-15' }, 'org-1', 'u1');
      expect(items.update).toHaveBeenLastCalledWith({ id: 'i1', organizationId: 'org-1' }, expect.objectContaining({ dueDate: '2026-12-15' }));

      await service.updateItem('i1', { dueDate: null }, 'org-1', 'u1');
      expect(items.update).toHaveBeenLastCalledWith({ id: 'i1', organizationId: 'org-1' }, expect.objectContaining({ dueDate: null }));
    });

    it('marcar pago grava quem e quando; desmarcar limpa', async () => {
      items.findOne.mockResolvedValue({ id: 'i1', isPaid: false, categoryId: null });

      await service.updateItem('i1', { isPaid: true }, 'org-1', 'u1');
      expect(items.update).toHaveBeenLastCalledWith({ id: 'i1', organizationId: 'org-1' }, expect.objectContaining({ isPaid: true, paidAt: expect.any(Date), paidBy: 'u1' }));

      items.findOne.mockResolvedValue({ id: 'i1', isPaid: true, categoryId: null });
      await service.updateItem('i1', { isPaid: false }, 'org-1', 'u1');
      expect(items.update).toHaveBeenLastCalledWith({ id: 'i1', organizationId: 'org-1' }, expect.objectContaining({ isPaid: false, paidAt: null, paidBy: null }));
    });

    it('manter a categoria desativada que já está no item não dá erro', async () => {
      items.findOne.mockResolvedValue({ id: 'i1', isPaid: false, categoryId: 'old' });

      await service.updateItem('i1', { categoryId: 'old', amount: 5 }, 'org-1', 'u1');

      expect(categories.findOne).not.toHaveBeenCalled();
      expect(items.update).toHaveBeenCalledWith({ id: 'i1', organizationId: 'org-1' }, expect.objectContaining({ categoryId: 'old', amount: '5.00' }));
    });

    it('item de outra organização: 404 sem gravar', async () => {
      items.findOne.mockResolvedValue(null);

      await expect(service.updateItem('i1', { amount: 5 }, 'org-2', 'u1')).rejects.toThrow('Item da planilha não encontrado.');
      expect(items.update).not.toHaveBeenCalled();
    });

    it('remover: soft delete na organização; inexistente = 404', async () => {
      items.update.mockResolvedValueOnce({ affected: 1 }).mockResolvedValueOnce({ affected: 0 });

      await expect(service.removeItem('i1', 'org-1', 'u1')).resolves.toEqual({ message: 'Item removido com sucesso.' });
      expect(items.update).toHaveBeenCalledWith({ id: 'i1', organizationId: 'org-1', isActive: true }, { isActive: false, updatedBy: 'u1' });
      await expect(service.removeItem('i1', 'org-1', 'u1')).rejects.toThrow(NotFoundException);
    });
  });

  describe('categorias', () => {
    it('nome repetido sem diferenciar acento e maiúscula: 409', async () => {
      categories.findOne.mockResolvedValue({ id: 'c1' });

      await expect(service.createCategory('ALIMENTACAO', 'org-1', 'u1')).rejects.toThrow(ConflictException);
      expect(categories.findOne).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'org-1', nameNormalized: 'alimentacao', isActive: true } }));
    });

    it('cadastro em paralelo (índice único) vira o mesmo 409', async () => {
      categories.findOne.mockResolvedValue(null);
      categories.save.mockRejectedValue({ driverError: { code: '23505', constraint: 'UQ_financial_budget_categories_org_name_active' } });

      await expect(service.createCategory('Hotel', 'org-1', 'u1')).rejects.toThrow('Já existe uma categoria com esse nome.');
    });

    it('renomear para o próprio nome com outra grafia é permitido', async () => {
      categories.findOne.mockResolvedValueOnce({ id: 'c1', isActive: true }).mockResolvedValueOnce({ id: 'c1' });

      await expect(service.renameCategory('c1', 'hotel', 'org-1', 'u1')).resolves.toEqual({ id: 'c1', name: 'hotel' });
    });

    it('categorias padrão só na primeira vez', async () => {
      query.mockResolvedValueOnce([{ count: 0 }]);
      await service.ensureDefaultCategories('org-1');
      const inserts = query.mock.calls.filter(([sql]) => String(sql).includes('INSERT INTO financial_budget_categories'));
      expect(inserts.map(([, params]) => params[1])).toEqual(['Funcionamento do abrigo', 'Hotel', 'Alimentação', 'Veterinário', 'Outros']);

      query.mockClear();
      query.mockResolvedValueOnce([{ count: 3 }]);
      await service.ensureDefaultCategories('org-1');
      expect(query).toHaveBeenCalledTimes(1);
    });
  });
});

describe('DTOs da planilha', () => {
  const errorsOf = async (cls: any, body: Record<string, unknown>) => {
    const errors = await validate(plainToInstance(cls, body));
    return Object.fromEntries(errors.map((e) => [e.property, Object.values(e.constraints ?? {})]));
  };

  it.each(['2026-1', '26-12', '2026-13', '2026-00', '12/2026'])('mês %s é inválido', async (month) => {
    expect((await errorsOf(BudgetMonthQueryDto, { month })).month).toEqual(['Mês deve estar no formato AAAA-MM.']);
  });

  it('item: valor maior que zero, 2 casas, até 1 milhão; descrição obrigatória', async () => {
    const base = { month: '2026-12', description: 'Copel', amount: 299.44 };
    expect(await errorsOf(CreateBudgetItemDto, base)).toEqual({});
    expect((await errorsOf(CreateBudgetItemDto, { ...base, amount: 0 })).amount).toEqual(['O valor deve ser maior que zero.']);
    expect((await errorsOf(CreateBudgetItemDto, { ...base, amount: 1.234 })).amount).toEqual(['O valor deve ser um número com no máximo 2 casas decimais.']);
    expect((await errorsOf(CreateBudgetItemDto, { ...base, amount: 1_000_000.01 })).amount).toHaveLength(1);
    expect((await errorsOf(CreateBudgetItemDto, { ...base, description: '   ' })).description).toEqual(['Informe a descrição.']);
    expect(await errorsOf(CreateBudgetItemDto, { ...base, dueDate: '2026-12-10' })).toEqual({});
    expect(await errorsOf(CreateBudgetItemDto, { ...base, dueDate: null })).toEqual({});
    expect((await errorsOf(CreateBudgetItemDto, { ...base, dueDate: '2026-02-30' })).dueDate).toEqual(['Informe uma data de vencimento válida.']);
    expect((await errorsOf(CreateBudgetItemDto, { ...base, dueDate: '10/12/2026' })).dueDate).toEqual(['Informe uma data de vencimento válida.']);
  });
});
