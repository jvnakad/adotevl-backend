import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const request = require('supertest');
import { Repository } from 'typeorm';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { TestAppModule, joinTeam, cleanupAccess } from './test-app.module';
import { Profile } from '../src/profile/profile.entity';
import { Organization } from '../src/organization/organization.entity';
import { User } from '../src/user/user.entity';
import { AccessLevel, Screen } from '../src/access/access';

const CNPJ_A = '88888888888821';
const CNPJ_B = '88888888888822';

describe('Planilha de gastos previstos do Financeiro (e2e)', () => {
  let app: INestApplication;
  let orgRepo: Repository<Organization>;
  let userRepo: Repository<User>;
  const orgs: Record<'a' | 'b', string> = {} as any;
  const tokens: Record<'a' | 'b' | 'viewer', string> = {} as any;

  const api = () => request(app.getHttpServer());
  const as = (key: 'a' | 'b' | 'viewer') => ({ Authorization: `Bearer ${tokens[key]}` });

  const cleanup = async (organizationId: string) => {
    await cleanupAccess(app, organizationId);
    await userRepo.delete({ organizationId });
    // Planilha cai junto (FK CASCADE)
    await orgRepo.delete({ id: organizationId });
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [TestAppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    await app.init();
    await app.listen(0);

    orgRepo = moduleFixture.get(getRepositoryToken(Organization));
    userRepo = moduleFixture.get(getRepositoryToken(User));
    const profileRepo: Repository<Profile> = moduleFixture.get(getRepositoryToken(Profile));

    for (const cnpj of [CNPJ_A, CNPJ_B]) {
      const existing = await orgRepo.findOne({ where: { cnpj } });
      if (existing) await cleanup(existing.id);
    }

    let profile = await profileRepo.findOne({ where: { name: 'ADMIN' } });
    if (!profile) {
      await profileRepo.save([{ name: 'ADMIN' }, { name: 'FINANCIAL' }, { name: 'VOLUNTEER' }]);
      profile = await profileRepo.findOne({ where: { name: 'ADMIN' } });
    }
    const password = await bcrypt.hash('senha123', 10);
    const makeUser = async (key: string, organizationId: string, n: number) => {
      const user = await userRepo.save({
        fullName: `Planilha ${key}`,
        cpf: `8888888882${n}`,
        email: `planilha.${key}@teste.com`,
        phone: `1190000882${n}`,
        password,
        profileId: profile.id,
        organizationId,
        isConfirmed: true,
        isApproved: true,
        isActive: true,
      });
      return user;
    };
    const login = async (email: string) => (await api().post('/auth/login').send({ email, password: 'senha123' })).body.access_token;

    orgs.a = (await orgRepo.save({ legalName: 'Org Planilha A', cnpj: CNPJ_A })).id;
    orgs.b = (await orgRepo.save({ legalName: 'Org Planilha B', cnpj: CNPJ_B })).id;
    const adminA = await makeUser('a', orgs.a, 1);
    const adminB = await makeUser('b', orgs.b, 2);
    const viewer = await makeUser('viewer', orgs.a, 3);
    await joinTeam(app, adminA, 'ADMIN');
    await joinTeam(app, adminB, 'ADMIN');
    await joinTeam(app, viewer, { [Screen.FINANCIAL]: AccessLevel.VIEW });
    tokens.a = await login(adminA.email);
    tokens.b = await login(adminB.email);
    tokens.viewer = await login(viewer.email);
  }, 30000);

  afterAll(async () => {
    await cleanup(orgs.a);
    await cleanup(orgs.b);
    await app.close();
  }, 30000);

  it('fluxo completo: categorias, itens, pago, contas fixas no mês seguinte e escopo da organização', async () => {
    // Categorias padrão na primeira vez
    const categories = await api().get('/financial/budget/categories').set(as('a'));
    expect(categories.status).toBe(200);
    expect(categories.body.map((c) => c.name)).toEqual(['Alimentação', 'Funcionamento do abrigo', 'Hotel', 'Outros', 'Veterinário']);
    const cat = Object.fromEntries(categories.body.map((c) => [c.name, c.id]));

    // Mês vazio
    const empty = await api().get('/financial/budget?month=2026-11').set(as('a'));
    expect(empty.status).toBe(200);
    expect(empty.body).toMatchObject({ month: '2026-11', items: [], totals: { planned: 0, paid: 0, pending: 0 } });

    const add = (body: Record<string, unknown>) => api().post('/financial/budget/items').set(as('a')).send({ month: '2026-11', ...body });
    const copel = await add({ description: 'Copel', amount: 299.44, categoryId: cat['Funcionamento do abrigo'], recurring: true, dueDate: '2026-11-30' });
    expect(copel.status).toBe(201);
    expect(copel.body).toMatchObject({ description: 'Copel', amount: 299.44, dueDate: '2026-11-30', recurring: true, isPaid: false, category: { name: 'Funcionamento do abrigo', isActive: true } });
    await add({ description: 'Hotel', amount: 1250, categoryId: cat.Hotel });
    const racao = await add({ description: 'Ração e Sache', amount: 1824.99, categoryId: cat['Alimentação'], recurring: true });
    expect(racao.body.dueDate).toBeNull();
    expect((await add({ description: 'Zero', amount: 0 })).status).toBe(400);
    expect((await add({ description: 'Data ruim', amount: 1, dueDate: '2026-02-30' })).status).toBe(400);

    // Pago só marca
    const paid = await api().patch(`/financial/budget/items/${copel.body.id}`).set(as('a')).send({ isPaid: true });
    expect(paid.status).toBe(200);
    expect(paid.body.isPaid).toBe(true);
    expect(paid.body.paidAt).toBeTruthy();

    const november = await api().get('/financial/budget?month=2026-11').set(as('a'));
    expect(november.body.items.map((i) => i.description)).toEqual(['Copel', 'Hotel', 'Ração e Sache']);
    expect(november.body.totals).toEqual({ planned: 3374.43, paid: 299.44, pending: 3074.99, count: 3, paidCount: 1 });
    expect(november.body.byCategory[0]).toMatchObject({ name: 'Alimentação', planned: 1824.99, paid: 0 });

    // Mês seguinte: só as contas fixas, não pagas, mesmo valor; abrir de novo não duplica
    const december = await api().get('/financial/budget?month=2026-12').set(as('a'));
    // Vencimento anda um mês junto
    expect(december.body.items.map((i) => [i.description, i.amount, i.isPaid, i.recurring, i.dueDate])).toEqual([
      ['Copel', 299.44, false, true, '2026-12-30'],
      ['Ração e Sache', 1824.99, false, true, null],
    ]);
    expect((await api().get('/financial/budget?month=2026-12').set(as('a'))).body.items).toHaveLength(2);

    // Ajusta dezembro: Copel mais cara, ração sai; janeiro herda isso
    const [copelDec, racaoDec] = december.body.items;
    expect((await api().patch(`/financial/budget/items/${copelDec.id}`).set(as('a')).send({ amount: 310 })).body.amount).toBe(310);
    expect((await api().delete(`/financial/budget/items/${racaoDec.id}`).set(as('a'))).status).toBe(200);
    const january = await api().get('/financial/budget?month=2027-01').set(as('a'));
    expect(january.body.items.map((i) => [i.description, i.amount, i.dueDate])).toEqual([['Copel', 310, '2027-01-30']]);
    // Tirar o vencimento
    expect((await api().patch(`/financial/budget/items/${january.body.items[0].id}`).set(as('a')).send({ dueDate: null })).body.dueDate).toBeNull();
    // Novembro não mudou
    expect((await api().get('/financial/budget?month=2026-11').set(as('a'))).body.items.find((i) => i.id === racao.body.id).amount).toBe(1824.99);

    // Categorias: duplicada, renomear, remover (itens antigos mantêm o nome; novos não usam)
    expect((await api().post('/financial/budget/categories').set(as('a')).send({ name: 'ALIMENTACAO' })).status).toBe(409);
    const renamed = await api().patch(`/financial/budget/categories/${cat.Hotel}`).set(as('a')).send({ name: 'Hotel dos cães' });
    expect(renamed.body).toEqual({ id: cat.Hotel, name: 'Hotel dos cães' });
    expect((await api().delete(`/financial/budget/categories/${cat.Hotel}`).set(as('a'))).status).toBe(200);
    const hotelItem = (await api().get('/financial/budget?month=2026-11').set(as('a'))).body.items.find((i) => i.description === 'Hotel');
    expect(hotelItem.category).toEqual({ id: cat.Hotel, name: 'Hotel dos cães', isActive: false });
    expect((await add({ description: 'Outro hotel', amount: 10, categoryId: cat.Hotel })).status).toBe(400);

    // Outra organização: nada da A
    const bCategories = await api().get('/financial/budget/categories').set(as('b'));
    expect(bCategories.body.map((c) => c.id)).not.toContain(cat['Alimentação']);
    expect((await api().get('/financial/budget?month=2026-11').set(as('b'))).body.items).toEqual([]);
    expect((await api().patch(`/financial/budget/items/${copel.body.id}`).set(as('b')).send({ amount: 1 })).status).toBe(404);
    expect((await api().delete(`/financial/budget/items/${copel.body.id}`).set(as('b'))).status).toBe(404);
    expect((await api().patch(`/financial/budget/categories/${cat['Alimentação']}`).set(as('b')).send({ name: 'X' })).status).toBe(404);
    expect((await api().post('/financial/budget/items').set(as('b')).send({ month: '2026-11', description: 'X', amount: 1, categoryId: cat['Alimentação'] })).status).toBe(404);

    // Só Visualizar: lê, não altera
    expect((await api().get('/financial/budget?month=2026-11').set(as('viewer'))).status).toBe(200);
    expect((await api().post('/financial/budget/items').set(as('viewer')).send({ month: '2026-11', description: 'X', amount: 1 })).status).toBe(403);

    // Mês inválido
    expect((await api().get('/financial/budget?month=2026-13').set(as('a'))).status).toBe(400);
  }, 30000);
});
