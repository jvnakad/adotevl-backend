import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AccessGuard } from '../access/access.guard';
import { RequireAccess } from '../access/access.decorator';
import { AccessLevel, hasLevel, Screen } from '../access/access';
import { VolunteerScheduleService } from './volunteer-schedule.service';
import { CreateScheduleLockDto, CreateShiftDto, UpdateScheduleHoursDto, UpdateShiftDto } from './dto/schedule.dto';
import { ScheduleHoursService } from './schedule-hours.service';

/** Quem gerencia a agenda (Editar em Agenda): marca/remove por qualquer um e ignora as 24h */
const actorOf = (req) => ({ id: req.user.id, canManage: !!req.access?.isAdmin || hasLevel(req.access?.permissions?.[Screen.SCHEDULE], AccessLevel.EDIT) });

@ApiTags('Agenda de voluntariado')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, AccessGuard)
@Controller('schedule')
export class VolunteerScheduleController {
  constructor(
    private readonly scheduleService: VolunteerScheduleService,
    private readonly hoursService: ScheduleHoursService,
  ) {}

  @Get()
  @RequireAccess(Screen.SCHEDULE, AccessLevel.VIEW)
  @ApiOperation({ summary: 'Mês da agenda', description: 'Acesso: Agenda (Visualizar). `month=AAAA-MM`. Nomes só para a equipe Admin; o próprio voluntário aparece como "Você".' })
  month(@Query('month') month: string, @Req() req) {
    return this.scheduleService.month(req.user.organizationId, month, { userId: req.user.id, isAdmin: !!req.access?.isAdmin });
  }

  @Get('me/program')
  @RequireAccess(Screen.SCHEDULE, AccessLevel.VIEW)
  @ApiOperation({ summary: 'Meu último programa da faculdade', description: 'Acesso: Agenda (Visualizar). `{ institutionId, institutionName, course }` ou null; faculdade inativa vem com institutionId/institutionName null e o curso preservado.' })
  myProgram(@Req() req) {
    return this.scheduleService.myProgram(req.user.id);
  }

  @Get('hours')
  @RequireAccess(Screen.SCHEDULE, AccessLevel.VIEW)
  @ApiOperation({ summary: 'Funcionamento do abrigo', description: 'Acesso: Agenda (Visualizar). Os 7 dias `{ weekday (0 = domingo), isOpen, open, close }`; também vem em `hours` no GET do mês.' })
  hours(@Req() req) {
    return this.hoursService.week(req.user.organizationId);
  }

  @Put('hours')
  @RequireAccess(Screen.SCHEDULE, AccessLevel.EDIT)
  @ApiOperation({ summary: 'Editar o funcionamento do abrigo', description: 'Acesso: Agenda (Editar). Substitui os 7 dias. Vale na hora para o painel e a LP; horários já marcados fora do novo funcionamento continuam.' })
  updateHours(@Body() dto: UpdateScheduleHoursDto, @Req() req) {
    return this.hoursService.update(req.user.organizationId, dto.days, req.user.id);
  }

  @Get('volunteers')
  @RequireAccess(Screen.SCHEDULE, AccessLevel.EDIT)
  @ApiOperation({ summary: 'Voluntários ativos para marcar por eles', description: 'Acesso: Agenda (Editar).' })
  volunteers(@Req() req) {
    return this.scheduleService.volunteers(req.user.organizationId);
  }

  @Post('shifts')
  @RequireAccess(Screen.SCHEDULE, AccessLevel.VIEW)
  @ApiOperation({ summary: 'Marcar horário', description: 'Acesso: Agenda (Visualizar) para si; `userId` exige Agenda (Editar). dentro do funcionamento do dia (`hours`), de amanhã até 60 dias, sem cruzar horário da mesma pessoa.' })
  book(@Body() dto: CreateShiftDto, @Req() req) {
    return this.scheduleService.book({ ...dto, organizationId: req.user.organizationId }, actorOf(req));
  }

  @Patch('shifts/:id')
  @RequireAccess(Screen.SCHEDULE, AccessLevel.VIEW)
  @ApiOperation({ summary: 'Trocar dia e horário', description: 'Acesso: Agenda (Visualizar) no próprio, até 24h antes; Agenda (Editar) em qualquer um. `date` opcional (sem ele, mesmo dia). Faculdade e curso continuam. O voluntário recebe e-mail com o horário antigo e o novo ("a ONG alterou" quando foi a equipe).' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateShiftDto, @Req() req) {
    return this.scheduleService.update(id, req.user.organizationId, dto, actorOf(req));
  }

  @Delete('shifts/:id')
  @RequireAccess(Screen.SCHEDULE, AccessLevel.VIEW)
  @ApiOperation({ summary: 'Desmarcar horário', description: 'Acesso: Agenda (Visualizar) no próprio, até 24h antes; Agenda (Editar) em qualquer um. O voluntário recebe e-mail (confirmação ou "a ONG cancelou").' })
  cancel(@Param('id', ParseUUIDPipe) id: string, @Req() req) {
    return this.scheduleService.cancel(id, req.user.organizationId, actorOf(req));
  }

  @Post('locks')
  @RequireAccess(Screen.SCHEDULE, AccessLevel.EDIT)
  @ApiOperation({ summary: 'Trancar dia', description: 'Acesso: Agenda (Editar). Desmarca quem estava no dia e avisa por e-mail.' })
  lock(@Body() dto: CreateScheduleLockDto, @Req() req) {
    return this.scheduleService.lock(req.user.organizationId, dto.date, dto.message, req.user.id);
  }

  @Delete('locks/:id')
  @RequireAccess(Screen.SCHEDULE, AccessLevel.EDIT)
  @ApiOperation({ summary: 'Destrancar dia', description: 'Acesso: Agenda (Editar).' })
  unlock(@Param('id', ParseUUIDPipe) id: string, @Req() req) {
    return this.scheduleService.unlock(id, req.user.organizationId, req.user.id);
  }
}
