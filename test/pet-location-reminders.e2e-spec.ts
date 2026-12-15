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
import { Pet, PetLocation, PetStatus } from '../src/pet/pet.entity';
import { AccessLevel, Screen } from '../src/access/access';
import { MedicalReminderService, MEDICAL_REMINDER_TYPE } from '../src/medical-record/medical-reminder.service';
import { addDays, todayInBrazil } from '../src/volunteer-schedule/schedule-time';

const CNPJ = '88888888888801';

describe('Localização do pet e lembretes do prontuário (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let orgRepo: Repository<Organization>;
  let userRepo: Repository<User>;
  let petRepo: Repository<Pet>;
  let reminders: MedicalReminderService;
  let orgId: string;
  let adminToken: string;
  const users: Record<'admin' | 'vet' | 'viewer', User> = {} as any;

  const cleanup = async (organizationId: string) => {
    await dataSource.query('DELETE FROM medical_records WHERE pet_id IN (SELECT id FROM pets WHERE organization_id = $1)', [organizationId]);
    await petRepo.delete({ organizationId });
    await cleanupAccess(app, organizationId);
    await userRepo.delete({ organizationId });
    await orgRepo.delete({ id: organizationId });
  };

  const api = () => request(app.getHttpServer());
  const reminderRows = () =>
    dataSource.query(`SELECT user_id AS "userId", title, link, metadata FROM notifications WHERE organization_id = $1 AND type = $2 ORDER BY created_at`, [orgId, MEDICAL_REMINDER_TYPE]);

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
    reminders = app.get(MedicalReminderService);
    const profileRepo: Repository<Profile> = moduleFixture.get(getRepositoryToken(Profile));

    const existing = await orgRepo.findOne({ where: { cnpj: CNPJ } });
    if (existing) await cleanup(existing.id);

    let profile = await profileRepo.findOne({ where: { name: 'ADMIN' } });
    if (!profile) {
      await profileRepo.save([{ name: 'ADMIN' }, { name: 'FINANCIAL' }, { name: 'VOLUNTEER' }]);
      profile = await profileRepo.findOne({ where: { name: 'ADMIN' } });
    }
    const org = await orgRepo.save({ legalName: 'Org Localização e Lembretes', cnpj: CNPJ });
    orgId = org.id;

    const password = await bcrypt.hash('senha123', 10);
    const makeUser = (key: string, n: number) =>
      userRepo.save({
        fullName: `Usuário ${key}`,
        cpf: `8888888880${n}`,
        email: `${key}.lembretes@teste.com`,
        phone: `1190000880${n}`,
        password,
        profileId: profile.id,
        organizationId: orgId,
        isConfirmed: true,
        isApproved: true,
        isActive: true,
      });
    users.admin = await makeUser('admin', 1);
    users.vet = await makeUser('vet', 2);
    users.viewer = await makeUser('viewer', 3);
    await joinTeam(app, users.admin, 'ADMIN');
    await joinTeam(app, users.vet, { [Screen.PETS]: AccessLevel.VIEW, [Screen.MEDICAL_RECORDS]: AccessLevel.EDIT });
    await joinTeam(app, users.viewer, { [Screen.PETS]: AccessLevel.VIEW, [Screen.MEDICAL_RECORDS]: AccessLevel.VIEW });

    const login = await api().post('/auth/login').send({ email: 'admin.lembretes@teste.com', password: 'senha123' });
    adminToken = login.body.access_token;
  }, 30000);

  afterAll(async () => {
    await cleanup(orgId);
    await app.close();
  }, 30000);

  const newPet = (body: Record<string, unknown>) =>
    api()
      .post('/pets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ species: 'Gato', animal: 'Persa', sex: 'Macho', birthDate: '2024-07', ...body });

  it('localização: padrão No abrigo, filtro no painel e fora da versão pública', async () => {
    const semLocal = await newPet({ name: 'Bidu' });
    expect(semLocal.status).toBe(201);
    expect(semLocal.body.location).toBe(PetLocation.ABRIGO);

    const lar = await newPet({ name: 'Luna', location: PetLocation.LAR_TEMPORARIO });
    expect(lar.body.location).toBe(PetLocation.LAR_TEMPORARIO);
    expect((await newPet({ name: 'Errado', location: 'CASA' })).status).toBe(400);

    const filtered = await api().get('/pets?location=LAR_TEMPORARIO').set('Authorization', `Bearer ${adminToken}`);
    expect(filtered.body.data.map((pet) => pet.name)).toEqual(['Luna']);
    expect((await api().get('/pets?location=CASA').set('Authorization', `Bearer ${adminToken}`)).status).toBe(400);

    const moved = await api()
      .put(`/pets/${semLocal.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ birthDate: '2024-07', location: PetLocation.HOTEL });
    expect(moved.status).toBe(200);
    expect(moved.body.location).toBe(PetLocation.HOTEL);

    // Site: lar temporário é endereço de voluntário, não sai nem filtra
    const pub = await api().get(`/pets?organizationId=${orgId}&location=LAR_TEMPORARIO`);
    expect(pub.status).toBe(200);
    expect(pub.body.data.length).toBeGreaterThanOrEqual(2);
    pub.body.data.forEach((pet) => expect(pet).not.toHaveProperty('location'));
  }, 30000);

  it('lembretes: 7 e 30 dias antes, só para quem edita o Prontuário, sem repetir', async () => {
    const today = todayInBrazil();
    const thor = await newPet({ name: 'Thor' });
    const adopted = await petRepo.save({ name: 'Mel', species: 'Gato', sex: 'Fêmea', birthDate: '2024-01', organizationId: orgId, status: PetStatus.ADOTADO });
    const record = (petId: string, nextDate: string, description: string) =>
      api().post('/medical-records').set('Authorization', `Bearer ${adminToken}`).send({ petId, date: today, type: 'VACINA', description, nextDate });

    const due = await record(thor.body.id, addDays(today, 7), 'V10');
    expect(due.status).toBe(201);
    await record(thor.body.id, addDays(today, 20), 'Antirrábica'); // fora das janelas
    await record(adopted.id, addDays(today, 7), 'V4'); // pet adotado

    expect(await reminders.run()).toBe(1);
    const rows = await reminderRows();
    expect(rows.map((row) => row.userId).sort()).toEqual([users.admin.id, users.vet.id].sort());
    expect(rows[0]).toMatchObject({ title: expect.stringMatching(/^Thor: vacina em 7 dias/), link: `/pets?prontuario=${thor.body.id}` });
    expect(rows[0].metadata).toMatchObject({ medicalRecordId: due.body.id, daysBefore: 7, daysLeft: 7 });

    // Segunda passada (ou outra instância): nada de novo
    expect(await reminders.run()).toBe(0);
    expect(await reminderRows()).toHaveLength(2);

    // Mudou a próxima data: a etapa de 30 dias da data nova sai
    const edited = await api().patch(`/medical-records/${due.body.id}`).set('Authorization', `Bearer ${adminToken}`).send({ nextDate: addDays(today, 30) });
    expect(edited.status).toBe(200);
    expect(await reminders.run()).toBe(1);
    const latest = (await reminderRows()).slice(-2);
    expect(latest.map((row) => row.metadata.daysBefore)).toEqual([30, 30]);
  }, 30000);
});
