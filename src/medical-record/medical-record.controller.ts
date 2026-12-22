import { Controller, Post, Get, Patch, Delete, Param, Body, Query, Request, UseGuards, UseInterceptors, UploadedFile, ParseUUIDPipe } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiBody, ApiConsumes } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AccessGuard } from '../access/access.guard';
import { RequireAccess } from '../access/access.decorator';
import { AccessLevel, Screen } from '../access/access';
import { MAX_MEDICAL_ATTACHMENT_SIZE, MedicalRecordService } from './medical-record.service';
import { MEDICAL_RECORD_TYPE_LABELS } from './medical-record.entity';
import { CreateMedicalRecordDto } from './dto/create-medical-record.dto';
import { UpdateMedicalRecordDto } from './dto/update-medical-record.dto';
import { PaginationDto } from '../common/pagination.dto';

@ApiTags('Histórico Médico')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, AccessGuard)
@Controller('medical-records')
export class MedicalRecordController {
  constructor(private readonly medicalRecordService: MedicalRecordService) {}

  @Post()
  @RequireAccess(Screen.MEDICAL_RECORDS, AccessLevel.EDIT)
  @ApiOperation({ summary: 'Registrar consulta médica', description: 'Acesso: Prontuário (Editar). Pet de outra organização: 404. type FALECIMENTO: date é a data do falecimento, um por pet, e o pet passa a INDISPONIVEL (pet ADOTADO continua ADOTADO).' })
  create(@Body() dto: CreateMedicalRecordDto, @Request() req) {
    return this.medicalRecordService.create(dto, req.user.id, req.user.organizationId);
  }

  // Antes de :id
  @Get('options')
  @RequireAccess(Screen.MEDICAL_RECORDS, AccessLevel.VIEW)
  @ApiOperation({ summary: 'Tipos de registro médico', description: 'Acesso: Prontuário (Visualizar). types: [{ value, label }] na ordem do select.' })
  options() {
    return { types: Object.entries(MEDICAL_RECORD_TYPE_LABELS).map(([value, label]) => ({ value, label })) };
  }

  @Get('pet/:petId')
  @RequireAccess(Screen.MEDICAL_RECORDS, AccessLevel.VIEW)
  @ApiOperation({ summary: 'Listar histórico médico por pet', description: 'Acesso: Prontuário (Visualizar). Pet de outra organização: 404.' })
  findByPet(@Param('petId', ParseUUIDPipe) petId: string, @Query() pagination: PaginationDto, @Request() req) {
    return this.medicalRecordService.findByPet(petId, pagination, req.user.organizationId);
  }

  @Get(':id')
  @RequireAccess(Screen.MEDICAL_RECORDS, AccessLevel.VIEW)
  @ApiOperation({ summary: 'Buscar registro médico por ID', description: 'Acesso: Prontuário (Visualizar). Registro de pet de outra organização: 404.' })
  findOne(@Param('id', ParseUUIDPipe) id: string, @Request() req) {
    return this.medicalRecordService.findOne(id, req.user.organizationId);
  }

  @Patch(':id')
  @RequireAccess(Screen.MEDICAL_RECORDS, AccessLevel.EDIT)
  @ApiOperation({ summary: 'Editar registro médico', description: 'Acesso: Prontuário (Editar). Registro de pet de outra organização: 404.' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateMedicalRecordDto, @Request() req) {
    return this.medicalRecordService.update(id, dto, req.user.id, req.user.organizationId);
  }

  @Post(':id/attachment')
  @RequireAccess(Screen.MEDICAL_RECORDS, AccessLevel.EDIT)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_MEDICAL_ATTACHMENT_SIZE } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  @ApiOperation({
    summary: 'Enviar arquivo do registro (laudo, exame, receita)',
    description: 'Acesso: Prontuário (Editar). Campo multipart "file": um PDF, JPEG, PNG ou WEBP de até 10 MB (acima = 413). Substitui o arquivo anterior. Devolve o registro com attachmentUrl (link de 1 hora) e attachmentName.',
  })
  setAttachment(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File, @Request() req) {
    return this.medicalRecordService.setAttachment(id, file, req.user.id, req.user.organizationId);
  }

  @Delete(':id/attachment')
  @RequireAccess(Screen.MEDICAL_RECORDS, AccessLevel.EDIT)
  @ApiOperation({ summary: 'Remover arquivo do registro', description: 'Acesso: Prontuário (Editar). Sem arquivo enviado: 404. Devolve o registro.' })
  removeAttachment(@Param('id', ParseUUIDPipe) id: string, @Request() req) {
    return this.medicalRecordService.removeAttachment(id, req.user.id, req.user.organizationId);
  }
}
