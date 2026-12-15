import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const request = require('supertest');
import { DataSource, Repository } from 'typeorm';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { TestAppModule, joinTeam, cleanupAccess } from './test-app.module';
import { Profile } from '../src/profile/profile.entity';
import { Organization } from '../src/organization/organization.entity';
import { User } from '../src/user/user.entity';
import { Pet } from '../src/pet/pet.entity';

const CNPJ_A = '88888888888811';
const CNPJ_B = '88888888888812';

describe('Prontuário só da própria organização (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let orgRepo: Repository<Organization>;
  let userRepo: Repository<User>;
  let petRepo: Repository<Pet>;
  const orgs: Record<'a' | 'b', string> = {} as any;
  const tokens: Record<'a' | 'b', string> = {} as any;

  const api = () => request(app.getHttpServer());

  const cleanup = async (organizationId: string) => {
    await dataSource.query('DELETE FROM medical_records WHERE pet_id IN (SELECT id FROM pets WHERE organization_id = $1)', [organizationId]);
    await petRepo.delete({ organizationId });
    await cleanupAccess(app, organizationId);
    await userRepo.delete({ organizationId });
    await orgRepo.delete({ id: organizationId });
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [TestAppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    await app.init();
    await app.listen(0);

    dataSource = app.get(DataSource);
    orgRepo = moduleFixture.get(getRepositoryToken(Organization));
    userRepo = moduleFixture.get(getRepositoryToken(User));
    petRepo = moduleFixture.get(getRepositoryToken(Pet));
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

    for (const [key, cnpj, n] of [['a', CNPJ_A, 1], ['b', CNPJ_B, 2]] as const) {
      const org = await orgRepo.save({ legalName: `Org Prontuário ${key.toUpperCase()}`, cnpj });
      orgs[key] = org.id;
      const admin = await userRepo.save({
        fullName: `Admin Prontuário ${key.toUpperCase()}`,
        cpf: `8888888881${n}`,
        email: `admin.prontuario.${key}@teste.com`,
        phone: `1190000881${n}`,
        password,
        profileId: profile.id,
        organizationId: org.id,
        isConfirmed: true,
        isApproved: true,
        isActive: true,
      });
      await joinTeam(app, admin, 'ADMIN');
      const login = await api().post('/auth/login').send({ email: admin.email, password: 'senha123' });
      tokens[key] = login.body.access_token;
    }
  }, 30000);

  afterAll(async () => {
    await cleanup(orgs.a);
    await cleanup(orgs.b);
    await app.close();
  }, 30000);

  it('outra organização não cria, lista, abre nem edita; a dona segue normal', async () => {
    const as = (key: 'a' | 'b') => ({ Authorization: `Bearer ${tokens[key]}` });

    const pet = await api().post('/pets').set(as('a')).send({ name: 'Thor', species: 'Gato', animal: 'Persa', sex: 'Macho', birthDate: '2024-07' });
    expect(pet.status).toBe(201);
    const petId = pet.body.id;

    const created = await api().post('/medical-records').set(as('a')).send({ petId, date: '2026-12-01', type: 'VACINA', description: 'V10' });
    expect(created.status).toBe(201);
    const recordId = created.body.id;

    // Organização B
    expect((await api().post('/medical-records').set(as('b')).send({ petId, date: '2026-12-01', type: 'VACINA', description: 'Intruso' })).status).toBe(404);
    expect((await api().get(`/medical-records/pet/${petId}`).set(as('b'))).status).toBe(404);
    expect((await api().get(`/medical-records/${recordId}`).set(as('b'))).status).toBe(404);
    expect((await api().patch(`/medical-records/${recordId}`).set(as('b')).send({ description: 'Alterado' })).status).toBe(404);

    // Organização A: nada mudou e tudo funciona
    const list = await api().get(`/medical-records/pet/${petId}`).set(as('a'));
    expect(list.status).toBe(200);
    expect(list.body.data.map((record) => record.description)).toEqual(['V10']);
    const edited = await api().patch(`/medical-records/${recordId}`).set(as('a')).send({ description: 'V10 reforço' });
    expect(edited.status).toBe(200);
    expect(edited.body.description).toBe('V10 reforço');
    expect((await api().get(`/medical-records/${recordId}`).set(as('a'))).body.description).toBe('V10 reforço');

    // Id que não é UUID: 400 em vez de erro do banco
    expect((await api().get('/medical-records/abc').set(as('a'))).status).toBe(400);
    expect((await api().get('/medical-records/pet/abc').set(as('a'))).status).toBe(400);
  }, 30000);
});
