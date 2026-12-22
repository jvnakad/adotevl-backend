import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Not } from 'typeorm';
import { MedicalRecordService } from './medical-record.service';
import { MedicalRecord, MedicalRecordType } from './medical-record.entity';
import { PetStatus } from '../pet/pet.entity';
import { addDays, todayInBrazil } from '../volunteer-schedule/schedule-time';
import { createMockRepository, MockRepository, pagination } from '../testing/mock-repository';

describe('MedicalRecordService', () => {
  let repo: MockRepository;
  let petRepo: MockRepository;
  let service: MedicalRecordService;
  let storage: { uploadPrivate: jest.Mock; removePrivate: jest.Mock; getSignedUrls: jest.Mock };

  beforeEach(() => {
    repo = createMockRepository();
    petRepo = createMockRepository();
    petRepo.findOne.mockResolvedValue({ id: 'p1', status: PetStatus.DISPONIVEL });
    // Transação com os mesmos repositórios falsos
    (repo as any).manager = {
      transaction: jest.fn(async (work) => work({ getRepository: (entity: unknown) => (entity === MedicalRecord ? repo : petRepo) })),
    };
    storage = {
      uploadPrivate: jest.fn(async () => undefined),
      removePrivate: jest.fn(async () => undefined),
      getSignedUrls: jest.fn(async (paths: string[]) => Object.fromEntries(paths.map((path) => [path, `https://signed/${path}`]))),
    };
    service = new MedicalRecordService(repo as any, petRepo as any, storage as any);
  });

  describe('create', () => {
    const dto = { petId: 'p1', date: '2026-01-01', type: MedicalRecordType.VACINA, description: 'V10' } as any;

    it('registra auditoria com pet da organização', async () => {
      const result = await service.create(dto, 'user-1', 'org-1');

      expect(petRepo.findOne).toHaveBeenCalledWith({ where: { id: 'p1', organizationId: 'org-1' }, select: { id: true, status: true } });
      expect(result).toEqual(expect.objectContaining({ ...dto, createdBy: 'user-1', updatedBy: 'user-1' }));
    });

    it('pet de outra organização: 404 e não grava', async () => {
      petRepo.findOne.mockResolvedValue(null);

      await expect(service.create(dto, 'user-1', 'org-2')).rejects.toThrow('Pet não encontrado.');
      expect(repo.save).not.toHaveBeenCalled();
    });
  });

  describe('findByPet', () => {
    it('lista só registros ativos do pet da organização', async () => {
      await service.findByPet('p1', pagination, 'org-1', true);

      expect(petRepo.findOne).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'p1', organizationId: 'org-1' } }));
      expect(repo.findAndCount).toHaveBeenCalledWith(expect.objectContaining({ where: { petId: 'p1', isActive: true } }));
    });

    it('pet de outra organização: 404 sem listar', async () => {
      petRepo.findOne.mockResolvedValue(null);

      await expect(service.findByPet('p1', pagination, 'org-2')).rejects.toThrow(NotFoundException);
      expect(repo.findAndCount).not.toHaveBeenCalled();
    });
  });

  it('findOne busca pelo pet da organização e lança NotFoundException quando não acha', async () => {
    repo.findOne.mockResolvedValue(null);

    await expect(service.findOne('x', 'org-1')).rejects.toThrow('Registro médico não encontrado.');
    expect(repo.findOne).toHaveBeenCalledWith({ where: { id: 'x', pet: { organizationId: 'org-1' } } });
  });

  describe('update', () => {
    it('registro de outra organização: 404 e não grava', async () => {
      repo.findOne.mockResolvedValue(null);

      await expect(service.update('x', { description: 'a' }, 'user-2', 'org-2')).rejects.toThrow(NotFoundException);
      expect(repo.update).not.toHaveBeenCalled();
    });

    it('grava com updatedBy e devolve o registro', async () => {
      repo.findOne.mockResolvedValueOnce({ id: 'r1' }).mockResolvedValueOnce({ id: 'r1', description: 'Reforço' });

      const result = await service.update('r1', { description: 'Reforço' }, 'user-2', 'org-1');

      expect(repo.update).toHaveBeenCalledWith('r1', { description: 'Reforço', updatedBy: 'user-2' });
      expect(result.description).toBe('Reforço');
      expect(repo.findOne).toHaveBeenLastCalledWith({ where: { id: 'r1', pet: { organizationId: 'org-1' } } });
    });
  });

  describe('falecimento', () => {
    const today = todayInBrazil();
    const death = { petId: 'p1', date: today, type: MedicalRecordType.FALECIMENTO, description: 'Parada cardíaca', nextDate: '2030-01-01' } as any;

    it('grava sem próxima data e passa o pet a INDISPONIVEL', async () => {
      const result = await service.create(death, 'user-1', 'org-1', true);

      expect(result).toEqual(expect.objectContaining({ type: MedicalRecordType.FALECIMENTO, date: today, nextDate: null }));
      expect(petRepo.update).toHaveBeenCalledWith({ id: 'p1', organizationId: 'org-1' }, { status: PetStatus.INDISPONIVEL, updatedBy: 'user-1' });
    });

    it('pet ADOTADO continua ADOTADO; outros tipos não mexem no pet', async () => {
      petRepo.findOne.mockResolvedValue({ id: 'p1', status: PetStatus.ADOTADO });
      await service.create(death, 'user-1', 'org-1', true);
      await service.create({ ...death, type: MedicalRecordType.EXAME }, 'user-1', 'org-1', true);

      expect(repo.save).toHaveBeenCalledTimes(2);
      expect(petRepo.update).not.toHaveBeenCalled();
    });

    it('data futura ou segundo falecimento do pet: 400 e não grava', async () => {
      await expect(service.create({ ...death, date: addDays(today, 1) }, 'user-1', 'org-1', true)).rejects.toThrow('não pode ser futura');
      repo.count.mockResolvedValue(1);
      await expect(service.create(death, 'user-1', 'org-1', true)).rejects.toThrow('já tem um registro de falecimento');
      expect(repo.save).not.toHaveBeenCalled();
      expect(petRepo.update).not.toHaveBeenCalled();
    });

    it('editar para FALECIMENTO marca o pet; editar o próprio falecimento não marca de novo', async () => {
      repo.findOne.mockResolvedValue({ id: 'r1', petId: 'p1', date: today, type: MedicalRecordType.EXAME });
      await service.update('r1', { type: MedicalRecordType.FALECIMENTO }, 'user-2', 'org-1', true);
      expect(repo.update).toHaveBeenCalledWith('r1', { type: MedicalRecordType.FALECIMENTO, nextDate: null, updatedBy: 'user-2' });
      expect(petRepo.update).toHaveBeenCalledTimes(1);

      repo.findOne.mockResolvedValue({ id: 'r1', petId: 'p1', date: today, type: MedicalRecordType.FALECIMENTO });
      await service.update('r1', { description: 'Corrigido' }, 'user-2', 'org-1', true);
      expect(petRepo.update).toHaveBeenCalledTimes(1);
      await expect(service.update('r1', { date: addDays(today, 1) }, 'user-2', 'org-1', true)).rejects.toThrow('não pode ser futura');
    });
  
    it('quem não é Admin: não lança (403), não encontra (404) e não lista', async () => {
      await expect(service.create(death, 'user-1', 'org-1')).rejects.toThrow(ForbiddenException);
      repo.findOne.mockResolvedValue({ id: 'r1', petId: 'p1', date: today, type: MedicalRecordType.EXAME });
      await expect(service.update('r1', { type: MedicalRecordType.FALECIMENTO }, 'u', 'org-1')).rejects.toThrow(ForbiddenException);

      repo.findOne.mockResolvedValue({ id: 'r1', petId: 'p1', date: today, type: MedicalRecordType.FALECIMENTO, attachmentPath: 'medical-records/p1/a.pdf' });
      const pdf = { originalname: 'laudo.pdf', buffer: Buffer.from('%PDF-1.4') } as any;
      await expect(service.findOne('r1', 'org-1')).rejects.toThrow(NotFoundException);
      await expect(service.update('r1', { type: MedicalRecordType.EXAME }, 'u', 'org-1')).rejects.toThrow(NotFoundException);
      await expect(service.setAttachment('r1', pdf, 'u', 'org-1')).rejects.toThrow(NotFoundException);
      await expect(service.removeAttachment('r1', 'u', 'org-1')).rejects.toThrow(NotFoundException);
      expect(repo.save).not.toHaveBeenCalled();
      expect(repo.update).not.toHaveBeenCalled();
      expect(storage.uploadPrivate).not.toHaveBeenCalled();

      await service.findByPet('p1', pagination, 'org-1');
      expect(repo.findAndCount).toHaveBeenCalledWith(expect.objectContaining({ where: { petId: 'p1', isActive: true, type: Not(MedicalRecordType.FALECIMENTO) } }));
      expect(service.typeOptions().map((option) => option.value)).not.toContain(MedicalRecordType.FALECIMENTO);
      expect(service.typeOptions(true)).toContainEqual({ value: MedicalRecordType.FALECIMENTO, label: 'Falecimento' });
    });
  });

  describe('arquivo do registro', () => {
    const file = (name: string, content: string) => ({ originalname: name, buffer: Buffer.from(content), size: content.length, mimetype: 'application/pdf' }) as any;
    const stored = { id: 'r1', petId: 'p1', type: MedicalRecordType.EXAME, attachmentPath: 'medical-records/p1/old.pdf', attachmentName: 'antigo.pdf' };

    it('sobe no bucket privado, grava e só então apaga o anterior', async () => {
      repo.findOne.mockResolvedValue(stored);
      await service.setAttachment('r1', file('laudo.pdf', '%PDF-1.4'), 'user-1', 'org-1');

      const [path, , mime] = storage.uploadPrivate.mock.calls[0];
      expect(path).toMatch(/^medical-records\/p1\/[0-9a-f-]+\.pdf$/);
      expect(mime).toBe('application/pdf');
      expect(repo.update).toHaveBeenCalledWith('r1', { attachmentPath: path, attachmentName: 'laudo.pdf', updatedBy: 'user-1' });
      expect(storage.removePrivate).toHaveBeenCalledWith(['medical-records/p1/old.pdf']);
    });

    it('sem arquivo, conteúdo que não é o da extensão ou tipo fora da lista: 400 sem subir', async () => {
      repo.findOne.mockResolvedValue(stored);
      await expect(service.setAttachment('r1', undefined, 'u', 'org-1')).rejects.toThrow('campo "file"');
      await expect(service.setAttachment('r1', file('laudo.pdf', '<html>'), 'u', 'org-1')).rejects.toThrow('Formato inválido');
      await expect(service.setAttachment('r1', file('fotos.zip', 'PK\x03\x04'), 'u', 'org-1')).rejects.toThrow('Formato inválido');
      expect(storage.uploadPrivate).not.toHaveBeenCalled();
    });

    it('registro de outra organização: 404 sem subir; falha ao gravar apaga o arquivo novo', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.setAttachment('r1', file('laudo.pdf', '%PDF-1.4'), 'u', 'org-2')).rejects.toThrow(NotFoundException);
      expect(storage.uploadPrivate).not.toHaveBeenCalled();

      repo.findOne.mockResolvedValue(stored);
      repo.update.mockRejectedValueOnce(new Error('banco'));
      await expect(service.setAttachment('r1', file('laudo.pdf', '%PDF-1.4'), 'u', 'org-1')).rejects.toThrow('banco');
      expect(storage.removePrivate).toHaveBeenCalledWith([storage.uploadPrivate.mock.calls[0][0]]);
      expect(storage.removePrivate).toHaveBeenCalledTimes(1);
    });

    it('resposta traz o link assinado e nunca o caminho; storage fora do ar não derruba o histórico', async () => {
      repo.findAndCount.mockResolvedValue([[stored, { id: 'r2', attachmentUrl: 'https://drive/x' }], 2]);

      const { data } = await service.findByPet('p1', pagination, 'org-1');
      expect(data[0]).toEqual(expect.objectContaining({ attachmentUrl: 'https://signed/medical-records/p1/old.pdf', attachmentName: 'antigo.pdf' }));
      expect(data[0]).not.toHaveProperty('attachmentPath');
      expect(data[1]).toEqual({ id: 'r2', attachmentUrl: 'https://drive/x', attachmentName: null });

      storage.getSignedUrls.mockRejectedValue(new Error('fora do ar'));
      expect((await service.findByPet('p1', pagination, 'org-1')).data[0].attachmentUrl).toBeNull();
    });

    it('editar com arquivo enviado ignora attachmentUrl (o link temporário não vai para o banco)', async () => {
      repo.findOne.mockResolvedValue(stored);
      await service.update('r1', { description: 'x', attachmentUrl: 'https://signed/medical-records/p1/old.pdf' }, 'u', 'org-1');

      expect(repo.update).toHaveBeenCalledWith('r1', { description: 'x', updatedBy: 'u' });
    });

    it('remover apaga o arquivo; sem arquivo é 404', async () => {
      repo.findOne.mockResolvedValue(stored);
      await service.removeAttachment('r1', 'u', 'org-1');
      expect(repo.update).toHaveBeenCalledWith('r1', { attachmentPath: null, attachmentName: null, updatedBy: 'u' });
      expect(storage.removePrivate).toHaveBeenCalledWith(['medical-records/p1/old.pdf']);

      repo.findOne.mockResolvedValue({ id: 'r1' });
      await expect(service.removeAttachment('r1', 'u', 'org-1')).rejects.toThrow('não tem arquivo');
    });
  });
});
