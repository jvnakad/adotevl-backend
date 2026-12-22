import { IsString, IsOptional, IsUUID, IsEnum, IsDateString, IsUrl } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MedicalRecordType } from '../medical-record.entity';

export class CreateMedicalRecordDto {
  @ApiProperty({ description: 'ID do pet' })
  @IsUUID()
  petId: string;

  @ApiProperty({ description: 'Data do registro (formato: YYYY-MM-DD). Em FALECIMENTO, a data do falecimento (não pode ser futura).' })
  @IsDateString({}, { message: 'Informe uma data válida no formato YYYY-MM-DD.' })
  date: string;

  @ApiProperty({ enum: MedicalRecordType, description: 'Tipo: CONSULTA, VACINA, MEDICACAO, EXAME, PROCEDIMENTO, FALECIMENTO' })
  @IsEnum(MedicalRecordType, { message: 'Tipo inválido. Use: CONSULTA, VACINA, MEDICACAO, EXAME, PROCEDIMENTO ou FALECIMENTO.' })
  type: MedicalRecordType;

  @ApiProperty({ description: 'Descrição' })
  @IsString()
  description: string;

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
