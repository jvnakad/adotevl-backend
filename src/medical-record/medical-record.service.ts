import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Not, Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import { MEDICAL_RECORD_TYPE_LABELS, MedicalRecord, MedicalRecordType } from './medical-record.entity';
import { Pet, PetStatus } from '../pet/pet.entity';
import { CreateMedicalRecordDto } from './dto/create-medical-record.dto';
import { UpdateMedicalRecordDto } from './dto/update-medical-record.dto';
import { PaginationDto } from '../common/pagination.dto';
import { paginate } from '../common/paginate.helper';
import { ScreenRealtimeService, ScreenChangeKind } from '../realtime/screen-realtime.service';
import { Screen } from '../access/access';
import { StorageService } from '../storage/storage.service';
import { inspectAttachment } from '../marketing/marketing-file-type';
import { cleanFileName } from '../marketing/marketing-attachment.service';
import { todayInBrazil } from '../volunteer-schedule/schedule-time';

export const MAX_MEDICAL_ATTACHMENT_SIZE = 10 * 1024 * 1024;
const ALLOWED_ATTACHMENT_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

/**
 * Registro médico não tem organização própria: pertence à organização do pet. Toda leitura e escrita
 * passa pelo pet da organização do usuário; de outra organização responde como inexistente (404).
 * FALECIMENTO (e o laudo) só existe para a equipe Admin: `isAdmin` é false por padrão, e aí o registro some das
 * leituras (404) e não pode ser lançado (403).
 */
@Injectable()
export class MedicalRecordService {
  private readonly logger = new Logger(MedicalRecordService.name);

  constructor(
    @InjectRepository(MedicalRecord)
    private readonly medicalRecordRepository: Repository<MedicalRecord>,
    @InjectRepository(Pet)
    private readonly petRepository: Repository<Pet>,
    private readonly storageService: StorageService,
    @Optional() private readonly screenRealtime?: ScreenRealtimeService,
  ) {}

  // Tempo real: avisa as telas abertas que algo mudou (o front busca de novo pela API). Nunca falha a ação.
  private changed(organizationId: string, kind: ScreenChangeKind, id?: string, actorId?: string | null) {
    return this.screenRealtime?.publish({ screens: [Screen.MEDICAL_RECORDS, Screen.PETS], organizationId, resource: 'medical-record', kind, id, actorId });
  }

  async create(dto: CreateMedicalRecordDto, createdBy: string, organizationId: string, isAdmin = false) {
    this.assertCanUseType(dto.type, isAdmin);
    const pet = await this.requirePet(dto.petId, organizationId);
    const isDeath = dto.type === MedicalRecordType.FALECIMENTO;
    if (isDeath) await this.assertValidDeath(dto.petId, dto.date);
    const record = this.medicalRecordRepository.create({ ...dto, ...(isDeath && { nextDate: null }), createdBy, updatedBy: createdBy });
    const saved = isDeath
      ? await this.medicalRecordRepository.manager.transaction(async (manager) => {
          const result = await manager.getRepository(MedicalRecord).save(record);
          await this.markUnavailable(manager, pet, organizationId, createdBy);
          return result;
        })
      : await this.medicalRecordRepository.save(record);
    await this.changed(organizationId, 'created', saved.id, createdBy);
    return this.present(saved);
  }

  async findByPet(petId: string, pagination: PaginationDto, organizationId: string, isAdmin = false) {
    await this.requirePet(petId, organizationId);
    const result = await paginate(this.medicalRecordRepository, pagination, { petId, isActive: true, ...(!isAdmin && { type: Not(MedicalRecordType.FALECIMENTO) }) });
    return { ...result, data: await this.presentAll(result.data) };
  }

  async findOne(id: string, organizationId: string, isAdmin = false) {
    return this.present(await this.requireRecord(id, organizationId, isAdmin));
  }

  /** Corrigir o tipo de um FALECIMENTO lançado por engano não mexe no pet: o status anterior volta pela tela de Pets. */
  async update(id: string, dto: UpdateMedicalRecordDto, updatedBy: string, organizationId: string, isAdmin = false) {
    const current = await this.requireRecord(id, organizationId, isAdmin);
    this.assertCanUseType(dto.type, isAdmin);
    const data: Partial<MedicalRecord> = { ...dto, updatedBy };
    // Com arquivo enviado, attachmentUrl da resposta é o link temporário: o front que reenvia o formulário não pode gravá-lo
    if (current.attachmentPath) delete data.attachmentUrl;

    if ((dto.type ?? current.type) === MedicalRecordType.FALECIMENTO) {
      const pet = await this.requirePet(current.petId, organizationId);
      await this.assertValidDeath(current.petId, dto.date ?? current.date, id);
      data.nextDate = null;
      await this.medicalRecordRepository.manager.transaction(async (manager) => {
        await manager.getRepository(MedicalRecord).update(id, data);
        if (current.type !== MedicalRecordType.FALECIMENTO) await this.markUnavailable(manager, pet, organizationId, updatedBy);
      });
    } else {
      await this.medicalRecordRepository.update(id, data);
    }
    await this.changed(organizationId, 'updated', id, updatedBy);
    return this.findOne(id, organizationId, isAdmin);
  }

  /** Um arquivo por registro: o novo substitui o anterior, que só sai do bucket depois de gravar. */
  async setAttachment(id: string, file: Express.Multer.File, updatedBy: string, organizationId: string, isAdmin = false) {
    if (!file) throw new BadRequestException('Envie o arquivo no campo "file".');
    const fileName = cleanFileName(file.originalname);
    // O tipo vem do conteúdo, não do Content-Type nem do nome
    const verdict = inspectAttachment(file.buffer, fileName);
    if (verdict.ok === false || !ALLOWED_ATTACHMENT_TYPES.includes(verdict.mime)) {
      throw new BadRequestException('Formato inválido. Envie um PDF ou uma imagem JPEG, PNG ou WEBP.');
    }
    const record = await this.requireRecord(id, organizationId, isAdmin);

    const path = `medical-records/${record.petId}/${randomUUID()}.${verdict.ext}`;
    await this.storageService.uploadPrivate(path, file.buffer, verdict.mime);
    try {
      await this.medicalRecordRepository.update(id, { attachmentPath: path, attachmentName: fileName, updatedBy });
    } catch (error) {
      await this.removeFile(path);
      throw error;
    }
    if (record.attachmentPath) await this.removeFile(record.attachmentPath);
    await this.changed(organizationId, 'updated', id, updatedBy);
    return this.findOne(id, organizationId, isAdmin);
  }

  async removeAttachment(id: string, updatedBy: string, organizationId: string, isAdmin = false) {
    const record = await this.requireRecord(id, organizationId, isAdmin);
    if (!record.attachmentPath) throw new NotFoundException('Este registro não tem arquivo enviado.');
    await this.medicalRecordRepository.update(id, { attachmentPath: null, attachmentName: null, updatedBy });
    await this.removeFile(record.attachmentPath);
    await this.changed(organizationId, 'updated', id, updatedBy);
    return this.findOne(id, organizationId, isAdmin);
  }

  /** Tipos que a pessoa pode ver e lançar, na ordem do select. */
  typeOptions(isAdmin = false) {
    return Object.entries(MEDICAL_RECORD_TYPE_LABELS)
      .filter(([value]) => isAdmin || value !== MedicalRecordType.FALECIMENTO)
      .map(([value, label]) => ({ value, label }));
  }

  private assertCanUseType(type: MedicalRecordType | undefined, isAdmin: boolean) {
    if (type === MedicalRecordType.FALECIMENTO && !isAdmin) throw new ForbiddenException('Só a equipe Admin pode registrar falecimento.');
  }

  private async requireRecord(id: string, organizationId: string, isAdmin: boolean) {
    const record = await this.medicalRecordRepository.findOne({ where: { id, pet: { organizationId } } });
    // Falecimento para quem não é Admin responde como inexistente, sem revelar que o registro existe
    if (!record || (record.type === MedicalRecordType.FALECIMENTO && !isAdmin)) throw new NotFoundException('Registro médico não encontrado.');
    return record;
  }

  private async requirePet(petId: string, organizationId: string) {
    const pet = await this.petRepository.findOne({ where: { id: petId, organizationId }, select: { id: true, status: true } });
    if (!pet) throw new NotFoundException('Pet não encontrado.');
    return pet;
  }

  private async assertValidDeath(petId: string, date: string, exceptId?: string) {
    if (date.slice(0, 10) > todayInBrazil()) throw new BadRequestException('A data do falecimento não pode ser futura.');
    const existing = await this.medicalRecordRepository.count({
      where: { petId, type: MedicalRecordType.FALECIMENTO, isActive: true, ...(exceptId && { id: Not(exceptId) }) },
    });
    if (existing) throw new BadRequestException('Este pet já tem um registro de falecimento. Edite o registro existente.');
  }

  // Pet adotado continua ADOTADO: mudar o status apagaria da lista quem adotou
  private async markUnavailable(manager: EntityManager, pet: Pet, organizationId: string, updatedBy: string) {
    if (pet.status === PetStatus.ADOTADO) return;
    await manager.getRepository(Pet).update({ id: pet.id, organizationId }, { status: PetStatus.INDISPONIVEL, updatedBy });
  }

  private async present(record: MedicalRecord) {
    return (await this.presentAll([record]))[0];
  }

  /** Resposta sem o caminho do bucket; com arquivo enviado, attachmentUrl é o link assinado (1 hora). */
  private async presentAll(records: MedicalRecord[]) {
    const paths = records.map((record) => record.attachmentPath).filter(Boolean);
    // Storage fora do ar não pode impedir de abrir o histórico: o registro sai sem o link
    const urls = paths.length
      ? await this.storageService.getSignedUrls(paths).catch((error): Record<string, string> => {
          this.logger.warn(`Falha ao gerar links dos anexos do prontuário: ${(error as Error).message}`);
          return {};
        })
      : {};
    return records.map(({ attachmentPath, ...record }) => ({
      ...record,
      attachmentUrl: attachmentPath ? (urls[attachmentPath] ?? null) : (record.attachmentUrl ?? null),
      attachmentName: record.attachmentName ?? null,
    }));
  }

  private async removeFile(path: string) {
    await this.storageService.removePrivate([path]).catch((error) => this.logger.warn(`Arquivo órfão no bucket (${path}): ${(error as Error).message}`));
  }
}
