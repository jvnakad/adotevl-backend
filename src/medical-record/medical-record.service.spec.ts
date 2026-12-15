import { NotFoundException } from '@nestjs/common';
import { MedicalRecordService } from './medical-record.service';
import { MedicalRecordType } from './medical-record.entity';
import { createMockRepository, MockRepository, pagination } from '../testing/mock-repository';

describe('MedicalRecordService', () => {
  let repo: MockRepository;
  let petRepo: MockRepository;
  let service: MedicalRecordService;

  beforeEach(() => {
    repo = createMockRepository();
    petRepo = createMockRepository();
    petRepo.findOne.mockResolvedValue({ id: 'p1' });
    service = new MedicalRecordService(repo as any, petRepo as any);
  });

  describe('create', () => {
    const dto = { petId: 'p1', date: '2026-01-01', type: MedicalRecordType.VACINA, description: 'V10' } as any;

    it('registra auditoria com pet da organização', async () => {
      const result = await service.create(dto, 'user-1', 'org-1');

      expect(petRepo.findOne).toHaveBeenCalledWith({ where: { id: 'p1', organizationId: 'org-1' }, select: { id: true } });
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
      await service.findByPet('p1', pagination, 'org-1');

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
});
