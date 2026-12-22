import { IsString, IsOptional, IsEnum, IsDateString, IsUrl } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { MedicalRecordType } from '../medical-record.entity';

export class UpdateMedicalRecordDto {
  @ApiPropertyOptional({ description: 'Data do registro (formato: YYYY-MM-DD). Em FALECIMENTO, a data do falecimento (não pode ser futura).' })
  @IsOptional()
  @IsDateString({}, { message: 'Informe uma data válida no formato YYYY-MM-DD.' })
  date?: string;

  @ApiPropertyOptional({ enum: MedicalRecordType, description: 'Tipo: CONSULTA, VACINA, MEDICACAO, EXAME, PROCEDIMENTO, FALECIMENTO' })
  @IsOptional()
  @IsEnum(MedicalRecordType, { message: 'Tipo inválido. Use: CONSULTA, VACINA, MEDICACAO, EXAME, PROCEDIMENTO ou FALECIMENTO.' })
  type?: MedicalRecordType;

  @ApiPropertyOptional({ description: 'Descrição' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ description: 'Nome do veterinário' })
  @IsOptional()
  @IsString()
  veterinarianName?: string;

  @ApiPropertyOptional({ description: 'Data da próxima consulta (formato: YYYY-MM-DD)' })
  @IsOptional()
  @IsDateString({}, { message: 'Informe uma data válida no formato YYYY-MM-DD.' })
  nextDate?: string;

  @ApiPropertyOptional({ description: 'Link do anexo (receita, exame, etc.). Ignorado enquanto houver arquivo enviado em POST :id/attachment.' })
  @IsOptional()
  @IsUrl({}, { message: 'Informe uma URL válida.' })
  attachmentUrl?: string;
}
