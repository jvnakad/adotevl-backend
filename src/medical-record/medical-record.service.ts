import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { MedicalRecord } from './medical-record.entity';
import { Pet } from '../pet/pet.entity';
import { CreateMedicalRecordDto } from './dto/create-medical-record.dto';
import { UpdateMedicalRecordDto } from './dto/update-medical-record.dto';
import { PaginationDto } from '../common/pagination.dto';
import { paginate } from '../common/paginate.helper';
import { ScreenRealtimeService, ScreenChangeKind } from '../realtime/screen-realtime.service';
import { Screen } from '../access/access';

/**
 * Registro médico não tem organização própria: pertence à organização do pet. Toda leitura e escrita
 * passa pelo pet da organização do usuário; de outra organização responde como inexistente (404).
 */
@Injectable()
export class MedicalRecordService {
  constructor(
    @InjectRepository(MedicalRecord)
    private readonly medicalRecordRepository: Repository<MedicalRecord>,
    @InjectRepository(Pet)
    private readonly petRepository: Repository<Pet>,
    @Optional() private readonly screenRealtime?: ScreenRealtimeService,
  ) {}

  // Tempo real: avisa as telas abertas que algo mudou (o front busca de novo pela API). Nunca falha a ação.
  private changed(organizationId: string, kind: ScreenChangeKind, id?: string, actorId?: string | null) {
    return this.screenRealtime?.publish({ screens: [Screen.MEDICAL_RECORDS, Screen.PETS], organizationId, resource: 'medical-record', kind, id, actorId });
  }

  async create(dto: CreateMedicalRecordDto, createdBy: string, organizationId: string) {
    await this.assertPetInOrganization(dto.petId, organizationId);
    const record = this.medicalRecordRepository.create({ ...dto, createdBy, updatedBy: createdBy });
    const saved = await this.medicalRecordRepository.save(record);
    await this.changed(organizationId, 'created', saved.id, createdBy);
    return saved;
  }

  async findByPet(petId: string, pagination: PaginationDto, organizationId: string) {
    await this.assertPetInOrganization(petId, organizationId);
    return paginate(this.medicalRecordRepository, pagination, { petId, isActive: true });
  }

  async findOne(id: string, organizationId: string) {
    const record = await this.medicalRecordRepository.findOne({ where: { id, pet: { organizationId } } });
    if (!record) throw new NotFoundException('Registro médico não encontrado.');
    return record;
  }

  async update(id: string, dto: UpdateMedicalRecordDto, updatedBy: string, organizationId: string) {
    await this.findOne(id, organizationId);
    await this.medicalRecordRepository.update(id, { ...dto, updatedBy });
    await this.changed(organizationId, 'updated', id, updatedBy);
    return this.findOne(id, organizationId);
  }

  private async assertPetInOrganization(petId: string, organizationId: string) {
    const pet = await this.petRepository.findOne({ where: { id: petId, organizationId }, select: { id: true } });
    if (!pet) throw new NotFoundException('Pet não encontrado.');
  }
}
