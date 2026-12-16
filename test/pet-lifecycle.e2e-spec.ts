import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const request = require('supertest');
import { TestAppModule, joinTeam, cleanupAccess } from './test-app.module';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Profile } from '../src/profile/profile.entity';
import { Organization } from '../src/organization/organization.entity';
import { User } from '../src/user/user.entity';
import { Pet } from '../src/pet/pet.entity';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcryptjs';

describe('Fluxo de ciclo de vida do pet (e2e)', () => {
  let app: INestApplication;
  let profileRepo: Repository<Profile>;
  let orgRepo: Repository<Organization>;
  let userRepo: Repository<User>;
  let petRepo: Repository<Pet>;
  let orgId: string;
  let adminToken: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [TestAppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe());
    await app.init();
    // Servidor escutando de verdade: sem isso o supertest abre uma porta por requisicao e, com muitas em paralelo, o CI derruba conexoes (ECONNRESET)
    await app.listen(0);

    profileRepo = moduleFixture.get(getRepositoryToken(Profile));
    orgRepo = moduleFixture.get(getRepositoryToken(Organization));
    userRepo = moduleFixture.get(getRepositoryToken(User));
    petRepo = moduleFixture.get(getRepositoryToken(Pet));

    // Limpeza prévia
    const existingOrg = await orgRepo.findOne({ where: { cnpj: '33333333333333' } });
    if (existingOrg) {
      await petRepo.delete({ organizationId: existingOrg.id });
      await cleanupAccess(app, existingOrg.id);
      await userRepo.delete({ organizationId: existingOrg.id });
      await orgRepo.delete({ id: existingOrg.id });
    }

    let adminProfile = await profileRepo.findOne({ where: { name: 'ADMIN' } });
    if (!adminProfile) {
      await profileRepo.save([{ name: 'ADMIN' }, { name: 'FINANCIAL' }, { name: 'VOLUNTEER' }]);
      adminProfile = await profileRepo.findOne({ where: { name: 'ADMIN' } });
    }

    const org = await orgRepo.save({ legalName: 'Org Pet Lifecycle', cnpj: '33333333333333' });
    orgId = org.id;

    const hashed = await bcrypt.hash('senha123', 10);
    const admin = await userRepo.save({
      fullName: 'Admin Pet Lifecycle',
      cpf: '55544433300',
      email: 'admin.pet.lifecycle@teste.com',
      phone: '11900000003',
      password: hashed,
      profileId: adminProfile.id,
      organizationId: org.id,
      isConfirmed: true,
      isApproved: true,
      isActive: true,
    });
    await joinTeam(app, admin, 'ADMIN');

    const loginRes = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'admin.pet.lifecycle@teste.com', password: 'senha123' });
    adminToken = loginRes.body.access_token;
  }, 30000);

  afterAll(async () => {
    await petRepo.delete({ organizationId: orgId });
    await cleanupAccess(app, orgId);
    await userRepo.delete({ organizationId: orgId });
    await orgRepo.delete({ id: orgId });
    await app.close();
  }, 30000);

  it('fluxo completo: cadastro → listagem → filtro por status → atualização → remoção', async () => {
    // 1. Admin cadastra um pet
    const createRes = await request(app.getHttpServer())
      .post('/pets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Bolinha', species: 'Cachorro', sex: 'M', birthDate: '2020-01', organizationId: orgId });
    expect(createRes.status).toBe(201);
    const petId = createRes.body.id;
    expect(createRes.body.status).toBe('DISPONIVEL');
    // Nascimento volta como mês/ano, com a idade calculada
    expect(createRes.body.birthDate).toBe('2020-01');
    expect(createRes.body.ageLabel).toMatch(/^\d+ anos/);
    expect(createRes.body).not.toHaveProperty('age');

    // 2. Pet aparece na listagem geral
    const listRes = await request(app.getHttpServer())
      .get('/pets')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listRes.status).toBe(200);
    const found = listRes.body.data.find(p => p.id === petId);
    expect(found).toBeDefined();

    // 3. Pet aparece no filtro por status DISPONIVEL
    const filterRes = await request(app.getHttpServer())
      .get('/pets?status=DISPONIVEL')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(filterRes.status).toBe(200);
    expect(filterRes.body.data.some(p => p.id === petId)).toBe(true);

    // 4. Atualização sem nascimento é recusada (o formulário sempre envia)
    const missingBirth = await request(app.getHttpServer())
      .put(`/pets/${petId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'EM_PROCESSO' });
    expect(missingBirth.status).toBe(400);

    // 4.1 Admin atualiza o status do pet para EM_PROCESSO
    const updateRes = await request(app.getHttpServer())
      .put(`/pets/${petId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'EM_PROCESSO', birthDate: '2020-01' });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.status).toBe('EM_PROCESSO');

    // 5. Pet não aparece mais no filtro DISPONIVEL
    const filterAfterUpdate = await request(app.getHttpServer())
      .get('/pets?status=DISPONIVEL')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(filterAfterUpdate.body.data.some(p => p.id === petId)).toBe(false);

    // 6. Admin remove o pet (soft delete)
    const deleteRes = await request(app.getHttpServer())
      .delete(`/pets/${petId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(deleteRes.status).toBe(200);

    // 7. Pet não aparece mais na listagem
    const listAfterDelete = await request(app.getHttpServer())
      .get('/pets')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listAfterDelete.body.data.some(p => p.id === petId)).toBe(false);
  }, 30000);

  it('fluxo de fotos: upload → fotos no GET → limite de 10 → remoção', async () => {
    const image = Buffer.from('fake-image');

    // 1. Pet recém-criado já retorna fotos vazia
    const createRes = await request(app.getHttpServer())
      .post('/pets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Mingau', species: 'Gato', sex: 'F', birthDate: '2022-05', organizationId: orgId });
    expect(createRes.status).toBe(201);
    expect(createRes.body.fotos).toEqual([]);
    const petId = createRes.body.id;

    // 2. Upload de 9 fotos
    let upload = request(app.getHttpServer())
      .post(`/pets/${petId}/photos`)
      .set('Authorization', `Bearer ${adminToken}`);
    for (let i = 0; i < 9; i++) {
      upload = upload.attach('photos', image, { filename: `foto${i}.jpg`, contentType: 'image/jpeg' });
    }
    const uploadRes = await upload;
    expect(uploadRes.status).toBe(201);
    expect(uploadRes.body.fotos).toHaveLength(9);
    expect(uploadRes.body.fotos[0].url).toContain(`${petId}/`);

    // 3. Fotos aparecem no GET por ID e na listagem
    const getRes = await request(app.getHttpServer())
      .get(`/pets/${petId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(getRes.body.fotos).toHaveLength(9);

    const listRes = await request(app.getHttpServer())
      .get('/pets')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listRes.body.data.find(p => p.id === petId).fotos).toHaveLength(9);

    // 4. Enviar mais 2 ultrapassa o limite de 10
    const overLimit = await request(app.getHttpServer())
      .post(`/pets/${petId}/photos`)
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('photos', image, { filename: 'a.jpg', contentType: 'image/jpeg' })
      .attach('photos', image, { filename: 'b.jpg', contentType: 'image/jpeg' });
    expect(overLimit.status).toBe(400);

    // 5. Arquivo que não é imagem é rejeitado
    const invalidType = await request(app.getHttpServer())
      .post(`/pets/${petId}/photos`)
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('photos', image, { filename: 'doc.pdf', contentType: 'application/pdf' });
    expect(invalidType.status).toBe(400);

    // 6. Remove uma foto
    const photoId = getRes.body.fotos[0].id;
    const deleteRes = await request(app.getHttpServer())
      .delete(`/pets/${petId}/photos/${photoId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(deleteRes.status).toBe(200);

    const afterDelete = await request(app.getHttpServer())
      .get(`/pets/${petId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(afterDelete.body.fotos).toHaveLength(8);
    expect(afterDelete.body.fotos.some(f => f.id === photoId)).toBe(false);

    // 7. Enquadramento: fotos antigas no centro; upload com "focus"; PATCH numa foto salva
    expect(afterDelete.body.fotos.every((f) => f.focusX === 50 && f.focusY === 50)).toBe(true);

    const withFocus = await request(app.getHttpServer())
      .post(`/pets/${petId}/photos`)
      .set('Authorization', `Bearer ${adminToken}`)
      .field('focus', JSON.stringify([{ x: 40, y: 20 }]))
      .attach('photos', image, { filename: 'foco.jpg', contentType: 'image/jpeg' });
    expect(withFocus.status).toBe(201);
    expect(withFocus.body.fotos).toHaveLength(9);
    expect(withFocus.body.fotos.filter((f) => f.focusX === 40 && f.focusY === 20)).toHaveLength(1);

    const badFocus = await request(app.getHttpServer())
      .post(`/pets/${petId}/photos`)
      .set('Authorization', `Bearer ${adminToken}`)
      .field('focus', JSON.stringify([{ x: 40, y: 120 }]))
      .attach('photos', image, { filename: 'foco.jpg', contentType: 'image/jpeg' });
    expect(badFocus.status).toBe(400);

    const focusPhotoId = afterDelete.body.fotos[0].id;
    const patchRes = await request(app.getHttpServer())
      .patch(`/pets/${petId}/photos/${focusPhotoId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ focusX: 10, focusY: 90 });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body).toEqual(expect.objectContaining({ id: focusPhotoId, focusX: 10, focusY: 90 }));

    const patchInvalid = await request(app.getHttpServer())
      .patch(`/pets/${petId}/photos/${focusPhotoId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ focusX: 10.5, focusY: 90 });
    expect(patchInvalid.status).toBe(400);

    const publicList = await request(app.getHttpServer()).get(`/pets?organizationId=${orgId}&limit=50`);
    const publicPet = publicList.body.data.find((p) => p.id === petId);
    expect(publicPet.fotos).toContainEqual({ url: expect.any(String), focusX: 10, focusY: 90 });

    // 8. Foto já removida retorna 404
    const deleteAgain = await request(app.getHttpServer())
      .delete(`/pets/${petId}/photos/${photoId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(deleteAgain.status).toBe(404);
  }, 30000);
});
