import { BadRequestException, Body, Controller, Delete, Get, Headers, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PasswordResetThrottlerGuard } from '../auth/password-reset-throttler.guard';
import { VolunteerScheduleService } from './volunteer-schedule.service';
import { ScheduleAccessService } from './schedule-access.service';
import { ScheduleInstitutionService } from './schedule-institution.service';
import { CancelShiftByTokenDto, PublicCreateShiftDto, RequestScheduleCodeDto, RescheduleShiftByTokenDto, RescheduleShiftDto, VerifyScheduleCodeDto } from './dto/schedule.dto';

/**
 * Agenda na LP. Sem identificação: só "Voluntário" + horário. Para marcar: código por e-mail →
 * sessão de 2h (header Authorization: Bearer <token>), sempre para o próprio voluntário.
 */
@ApiTags('Agenda de voluntariado (pública)')
@Controller('public/schedule')
export class PublicScheduleController {
  constructor(
    private readonly scheduleService: VolunteerScheduleService,
    private readonly accessService: ScheduleAccessService,
    private readonly institutions: ScheduleInstitutionService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * ATENÇÃO (provisório): hoje existe uma única organização, então a LP pode omitir `organizationId` e a API usa a
   * organização ativa mais antiga. Quando houver mais de uma, a LP deverá sempre informar o id e este fallback precisa sair.
   */
  private async resolveOrganizationId(raw?: string): Promise<string> {
    if (raw !== undefined && raw !== '') {
      if (!isUUID(raw)) throw new BadRequestException('Organização inválida.');
      return raw;
    }
    const [row] = await this.dataSource.query('SELECT id FROM organizations WHERE "isActive" = true ORDER BY created_at ASC LIMIT 1');
    if (!row) throw new BadRequestException('Organização não encontrada.');
    return row.id;
  }

  @Get()
  @ApiOperation({ summary: 'Mês da agenda (LP)', description: 'Rota pública. `organizationId` e `month=AAAA-MM`. Nunca traz nomes; com a sessão, os horários do próprio voluntário vêm com `mine` e `id`.' })
  async month(@Query('organizationId') rawOrganizationId: string, @Query('month') month: string, @Headers('authorization') authorization?: string) {
    const organizationId = await this.resolveOrganizationId(rawOrganizationId);
    const session = await this.accessService.optionalSession(authorization);
    const userId = session?.organizationId === organizationId ? session.userId : null;
    return this.scheduleService.month(organizationId, month, { userId, isAdmin: false });
  }

  @Get('institutions')
  // Dado público só de leitura: limite próprio e mais folgado (redes de campus compartilham IP); code/verify/shifts seguem no padrão
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @UseGuards(PasswordResetThrottlerGuard)
  @ApiOperation({ summary: 'Faculdades do programa (LP)', description: 'Rota pública. `organizationId`. Só as ativas, em ordem alfabética: `[{ id, name }]`.' })
  async findInstitutions(@Query('organizationId') rawOrganizationId?: string) {
    return this.institutions.findActive(await this.resolveOrganizationId(rawOrganizationId));
  }

  @Post('code')
  @UseGuards(PasswordResetThrottlerGuard)
  @ApiOperation({ summary: 'Pedir código por e-mail', description: 'Rota pública. `{ status, message }`: SENT (código enviado), NOT_VOLUNTEER (e-mail sem cadastro: a LP oferece o cadastro de volante) ou PENDING (cadastro em análise ou inativo).' })
  requestCode(@Body() dto: RequestScheduleCodeDto) {
    return this.accessService.requestCode(dto.email, dto.organizationId);
  }

  @Post('verify')
  @UseGuards(PasswordResetThrottlerGuard)
  @ApiOperation({ summary: 'Validar código', description: 'Rota pública. Devolve `{ token, firstName, program }` (sessão de 2h da agenda). `program` = último programa usado `{ institutionId, institutionName, course }` ou null; faculdade inativa vem com institutionId/institutionName null e o curso preservado.' })
  verify(@Body() dto: VerifyScheduleCodeDto) {
    return this.accessService.verify(dto.email, dto.code, dto.organizationId);
  }

  @Post('shifts')
  @UseGuards(PasswordResetThrottlerGuard)
  @ApiOperation({ summary: 'Marcar horário (LP)', description: 'Sessão da agenda. Mesmas regras do sistema. Cada marcação consome o código: outro horário exige novo código (401).' })
  async book(@Body() dto: PublicCreateShiftDto, @Headers('authorization') authorization: string) {
    const { userId, organizationId, codeId } = await this.accessService.session(authorization);
    await this.accessService.assertCanBook(codeId);
    const shift = await this.scheduleService.book({ ...dto, organizationId }, { id: userId, canManage: false, public: true });
    // Só consome depois de marcar: erro de validação (horário cruzado, dia trancado) não gasta o código
    await this.accessService.markBooked(codeId);
    return shift;
  }

  @Get('mine')
  @ApiOperation({ summary: 'Meus horários (LP)', description: 'Sessão da agenda. Horários futuros do próprio voluntário: `[{ id, date, startTime, endTime, notes, institutionName, course, canChange }]`; `canChange` false = menos de 24h (fale com a ONG).' })
  async mine(@Headers('authorization') authorization: string) {
    const { userId, organizationId } = await this.accessService.session(authorization);
    return this.scheduleService.mine(userId, organizationId);
  }

  @Patch('shifts/:id')
  @UseGuards(PasswordResetThrottlerGuard)
  @ApiOperation({ summary: 'Reagendar horário (LP)', description: 'Sessão da agenda. Novo dia e horário num passo só, até 24h antes do horário atual; faculdade e curso continuam. Não consome o código. Manda e-mail com o antigo e o novo.' })
  async reschedule(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RescheduleShiftDto, @Headers('authorization') authorization: string) {
    const { userId, organizationId } = await this.accessService.session(authorization);
    const updated = await this.scheduleService.update(id, organizationId, { date: dto.date, startTime: dto.startTime, endTime: dto.endTime }, { id: userId, canManage: false, public: true });
    return this.scheduleService.ownView(updated);
  }

  @Delete('shifts/:id')
  @ApiOperation({ summary: 'Desmarcar horário (LP)', description: 'Sessão da agenda. Até 24h antes.' })
  async cancel(@Param('id', ParseUUIDPipe) id: string, @Headers('authorization') authorization: string) {
    const { userId, organizationId } = await this.accessService.session(authorization);
    return this.scheduleService.cancel(id, organizationId, { id: userId, canManage: false, public: true });
  }

  @Post('cancel')
  @UseGuards(PasswordResetThrottlerGuard)
  @ApiOperation({ summary: 'Desmarcar pelo link do e-mail', description: 'Rota pública. Até 24h antes. Vale para o "Gerenciar agendamento" e para o antigo link "Desmarcar" (`?desmarcar=`).' })
  cancelByToken(@Body() dto: CancelShiftByTokenDto) {
    return this.scheduleService.cancelByToken(dto.token);
  }

  @Post('manage')
  @UseGuards(PasswordResetThrottlerGuard)
  @ApiOperation({ summary: 'Abrir "Gerenciar agendamento"', description: 'Rota pública (token no corpo, não na URL da API). `{ id, date, startTime, endTime, notes, institutionName, course, canChange, firstName }`; 404 se já desmarcado.' })
  manage(@Body() dto: CancelShiftByTokenDto) {
    return this.scheduleService.findByToken(dto.token);
  }

  @Post('manage/reschedule')
  @UseGuards(PasswordResetThrottlerGuard)
  @ApiOperation({ summary: 'Reagendar pelo link do e-mail', description: 'Rota pública. Mesmas regras do voluntário: até 24h antes; faculdade e curso continuam; o link segue valendo para o novo horário.' })
  rescheduleByToken(@Body() dto: RescheduleShiftByTokenDto) {
    return this.scheduleService.rescheduleByToken(dto.token, { date: dto.date, startTime: dto.startTime, endTime: dto.endTime });
  }
}
