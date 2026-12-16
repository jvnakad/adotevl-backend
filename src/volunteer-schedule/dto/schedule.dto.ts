import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEmail, IsInt, Max, Min, ValidateNested, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsCalendarDate } from '../../common/validation/calendar-date';
import { DATE_PATTERN, TIME_PATTERN } from '../schedule-time';
import { IsMarketingName, trimText } from '../../marketing/dto/marketing-text';

const DATE_MESSAGE = { message: 'Informe a data no formato AAAA-MM-DD.' };
const TIME_MESSAGE = { message: 'Horário no formato HH:MM, em passos de 30 minutos.' };

export class ShiftTimesDto {
  @ApiProperty({ description: 'Início (HH:MM, passos de 30 min, dentro do funcionamento do dia: GET /schedule devolve `hours`)' })
  @Matches(TIME_PATTERN, TIME_MESSAGE)
  startTime: string;

  @ApiProperty({ description: 'Fim (HH:MM, passos de 30 min, dentro do funcionamento do dia)' })
  @Matches(TIME_PATTERN, TIME_MESSAGE)
  endTime: string;

  @ApiPropertyOptional({ description: 'Observação (só a equipe Admin e o próprio voluntário veem)' })
  @IsOptional()
  @IsString()
  @MaxLength(300, { message: 'A observação tem no máximo 300 caracteres.' })
  notes?: string;
}

/** Trocar horário pelo painel: o dia é opcional (sem ele, fica o mesmo). */
export class UpdateShiftDto extends ShiftTimesDto {
  @ApiPropertyOptional({ description: 'Novo dia (AAAA-MM-DD). Sem ele, o horário continua no mesmo dia.' })
  @IsOptional()
  @Matches(DATE_PATTERN, DATE_MESSAGE)
  @IsCalendarDate()
  date?: string;
}

/** Reagendar pela LP (sessão ou link "Gerenciar agendamento"): dia e horário num passo só; faculdade e curso continuam. */
export class RescheduleShiftDto {
  @ApiProperty({ description: 'Novo dia (AAAA-MM-DD)' })
  @Matches(DATE_PATTERN, DATE_MESSAGE)
  @IsCalendarDate()
  date: string;

  @ApiProperty({ description: 'Início (HH:MM, passos de 30 min)' })
  @Matches(TIME_PATTERN, TIME_MESSAGE)
  startTime: string;

  @ApiProperty({ description: 'Fim (HH:MM, passos de 30 min)' })
  @Matches(TIME_PATTERN, TIME_MESSAGE)
  endTime: string;
}

/** Marcar pela LP (sessão do código por e-mail): sempre para o próprio voluntário. */
export class PublicCreateShiftDto extends ShiftTimesDto {
  @ApiProperty({ description: 'Dia (AAAA-MM-DD)' })
  @Matches(DATE_PATTERN, DATE_MESSAGE)
  @IsCalendarDate()
  date: string;

  @ApiPropertyOptional({ description: 'Faculdade do programa de horas complementares (ativa e da mesma organização). Vai junto com `course`, ou nenhum dos dois.' })
  @IsOptional()
  @IsUUID('4', { message: 'Faculdade inválida.' })
  institutionId?: string;

  @ApiPropertyOptional({ description: 'Curso do aluno, texto livre de 2 a 120 caracteres (sem espaços nas pontas). Vai junto com `institutionId`.' })
  @IsOptional()
  // Curso só com espaços conta como ausente: a regra do par (service) responde com a mensagem certa
  @Transform((params) => {
    const value = trimText(params);
    return value === '' ? undefined : value;
  })
  @IsString({ message: 'Informe o curso.' })
  @Matches(/^[^\p{Cc}\p{Cf}]*$/u, { message: 'O curso contém caracteres inválidos.' })
  @MinLength(2, { message: 'O curso precisa ter entre 2 e 120 caracteres.' })
  @MaxLength(120, { message: 'O curso precisa ter entre 2 e 120 caracteres.' })
  course?: string;
}

export class CreateShiftDto extends PublicCreateShiftDto {
  @ApiPropertyOptional({ description: 'Marcar por outro voluntário (Agenda: Editar)' })
  @IsOptional()
  @IsUUID('4', { message: 'Voluntário inválido.' })
  userId?: string;
}

export class CreateScheduleLockDto {
  @ApiProperty({ description: 'Dia a trancar (AAAA-MM-DD)' })
  @Matches(DATE_PATTERN, DATE_MESSAGE)
  @IsCalendarDate()
  date: string;

  @ApiProperty({ description: 'Mensagem exibida na LP e no sistema' })
  @IsString()
  @IsNotEmpty({ message: 'Escreva a mensagem do dia trancado.' })
  @MaxLength(200, { message: 'A mensagem tem no máximo 200 caracteres.' })
  message: string;
}

export class RequestScheduleCodeDto {
  @ApiProperty({ description: 'E-mail do voluntário' })
  @IsEmail({}, { message: 'Informe um e-mail válido.' })
  email: string;

  @ApiProperty({ description: 'Organização' })
  @IsString()
  @IsNotEmpty({ message: 'A organização é obrigatória.' })
  organizationId: string;
}

export class VerifyScheduleCodeDto extends RequestScheduleCodeDto {
  @ApiProperty({ description: 'Código de 6 dígitos recebido por e-mail' })
  @Matches(/^\d{6}$/, { message: 'O código tem 6 números.' })
  code: string;
}

export class CancelShiftByTokenDto {
  @ApiProperty({ description: 'Token do link do e-mail ("Gerenciar agendamento" ou o antigo "Desmarcar")' })
  @IsUUID('4', { message: 'Link de desmarcar inválido.' })
  token: string;
}

export class RescheduleShiftByTokenDto extends RescheduleShiftDto {
  @ApiProperty({ description: 'Token do link "Gerenciar agendamento" do e-mail' })
  @IsUUID('4', { message: 'Link inválido.' })
  token: string;
}

export class CreateScheduleInstitutionDto {
  @ApiProperty({ example: 'PUCPR', description: 'Nome da faculdade (até 80 caracteres; único na organização, sem diferenciar acento e maiúscula)' })
  @IsMarketingName(80, 'Informe o nome da faculdade.')
  name: string;
}

export class UpdateScheduleInstitutionDto {
  @ApiPropertyOptional({ description: 'Novo nome da faculdade' })
  @IsOptional()
  @IsMarketingName(80, 'Informe o nome da faculdade.')
  name?: string;

  @ApiPropertyOptional({ description: 'Ativar (true) ou desativar (false)' })
  @IsOptional()
  @IsBoolean({ message: 'Informe true ou false.' })
  isActive?: boolean;
}

export class ScheduleDayHoursDto {
  @ApiProperty({ description: 'Dia da semana: 0 = domingo ... 6 = sábado' })
  @IsInt({ message: 'Dia da semana inválido.' })
  @Min(0, { message: 'Dia da semana inválido.' })
  @Max(6, { message: 'Dia da semana inválido.' })
  weekday: number;

  @ApiProperty({ description: 'false = abrigo fechado nesse dia (ninguém marca)' })
  @IsBoolean({ message: 'Informe se o abrigo abre nesse dia.' })
  isOpen: boolean;

  @ApiProperty({ example: '08:00', description: 'Abertura (HH:MM, passos de 30 min)' })
  @Matches(TIME_PATTERN, TIME_MESSAGE)
  open: string;

  @ApiProperty({ example: '16:00', description: 'Fechamento (HH:MM, passos de 30 min, depois da abertura)' })
  @Matches(TIME_PATTERN, TIME_MESSAGE)
  close: string;
}

export class UpdateScheduleHoursDto {
  @ApiProperty({ type: [ScheduleDayHoursDto], description: 'Os 7 dias da semana, um de cada' })
  @IsArray({ message: 'Envie os 7 dias da semana.' })
  @ArrayMinSize(7, { message: 'Envie os 7 dias da semana.' })
  @ArrayMaxSize(7, { message: 'Envie os 7 dias da semana.' })
  @ValidateNested({ each: true })
  @Type(() => ScheduleDayHoursDto)
  days: ScheduleDayHoursDto[];
}
