import { Controller, Post, Get, Patch, Param, Body, Query, Request, UseGuards, ParseUUIDPipe } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AccessGuard } from '../access/access.guard';
import { AdminOnly, RequireAccess } from '../access/access.decorator';
import { AccessLevel, Screen } from '../access/access';
import { MedicalRecordService } from './medical-record.service';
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
  @ApiOperation({ summary: 'Registrar consulta médica', description: 'Acesso: Prontuário (Editar). Pet de outra organização: 404.' })
  create(@Body() dto: CreateMedicalRecordDto, @Request() req) {
    return this.medicalRecordService.create(dto, req.user.id, req.user.organizationId);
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
}
