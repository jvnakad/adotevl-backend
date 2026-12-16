import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { Between, DataSource, IsNull, MoreThanOrEqual, Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import { VolunteerShift } from './volunteer-shift.entity';
import { ScheduleLock } from './schedule-lock.entity';
import { ScheduleInstitution } from './schedule-institution.entity';
import { programOf } from './schedule-access.service';
import { User } from '../user/user.entity';
import { MailService } from '../mail/mail.service';
import { ScheduleRealtimeService } from './schedule-realtime.service';
import { ScheduleNotifier } from './schedule-notifier.service';
import { ScheduleHoursService } from './schedule-hours.service';
import {
  addDays,
  canChangeShift,
  MAX_DAYS_AHEAD,
  monthRange,
  MONTH_PATTERN,
  startsAt,
  todayInBrazil,
} from './schedule-time';

/** Quem age na agenda: `canManage` = Editar em Agenda (marca/remove por qualquer um, ignora as 24h). */
export interface ScheduleActor {
  id: string;
  canManage: boolean;
  /** Ação vinda da LP: o evento em tempo real não leva autor nem clientId */
  public?: boolean;
}

/** Novo dia e horário (reagendar). Sem `date`, fica o mesmo dia; sem `notes`, a observação continua. */
export interface ShiftChangeInput {
  date?: string;
  startTime: string;
  endTime: string;
  notes?: string;
}

/** Quem olha a agenda: equipe Admin vê nomes; `userId` null = LP sem identificação. */
export interface ScheduleViewer {
  userId: string | null;
  isAdmin: boolean;
}

export interface BookShiftInput {
  organizationId: string;
  date: string;
  startTime: string;
  endTime: string;
  notes?: string;
  /** Marcar por outro voluntário (só quem gerencia a agenda) */
  userId?: string;
  /** Programa de horas complementares: faculdade e curso vão juntos ou nenhum dos dois (RN-09) */
  institutionId?: string;
  course?: string;
}

const TOO_LATE = 'Faltam menos de 24h para o horário. Fale com a ONG pelo WhatsApp.';
const INSTITUTION_UNAVAILABLE = 'Essa faculdade não está mais disponível, escolha outra.';

const overlaps = (a: { startTime: string; endTime: string }, b: { startTime: string; endTime: string }) =>
  a.startTime < b.endTime && b.startTime < a.endTime;

@Injectable()
export class VolunteerScheduleService {
  constructor(
    @InjectRepository(VolunteerShift)
    private readonly shiftRepository: Repository<VolunteerShift>,
    @InjectRepository(ScheduleLock)
    private readonly lockRepository: Repository<ScheduleLock>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly mailService: MailService,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly realtime: ScheduleRealtimeService,
    private readonly notifier: ScheduleNotifier,
    private readonly hours: ScheduleHoursService,
  ) {}

  /** Mês da agenda. Nomes só para a equipe Admin; o próprio voluntário se vê como "Você". `hours` = funcionamento da semana. */
  async month(organizationId: string, month: string, viewer: ScheduleViewer) {
    if (!MONTH_PATTERN.test(month ?? '')) throw new BadRequestException('Informe o mês no formato AAAA-MM.');
    const { from, to } = monthRange(month);
    const [shifts, locks, hours] = await Promise.all([
      this.shiftRepository.find({
        where: { organizationId, date: Between(from, to), cancelledAt: IsNull() },
        relations: { user: true },
        order: { date: 'ASC', startTime: 'ASC' },
      }),
      this.lockRepository.find({ where: { organizationId, date: Between(from, to) }, order: { date: 'ASC' } }),
      this.hours.week(organizationId),
    ]);

    return {
      month,
      hours,
      locks: locks.map(({ id, date, message }) => ({ id, date, message })),
      shifts: shifts.map((shift) => {
        const mine = !!viewer.userId && shift.userId === viewer.userId;
        const visible = viewer.isAdmin || mine;
        return {
          id: visible ? shift.id : null,
          date: shift.date,
          startTime: shift.startTime,
          endTime: shift.endTime,
          name: viewer.isAdmin ? shift.user?.fullName : mine ? 'Você' : 'Voluntário',
          mine,
          notes: visible ? (shift.notes ?? null) : null,
          // Mesma regra do nome: quem vê o nome vê faculdade e curso (D-07); snapshot da época da reserva
          institutionName: visible ? shift.institutionName : null,
          course: visible ? shift.course : null,
        };
      }),
    };
  }

  async book(input: BookShiftInput, actor: ScheduleActor, now = new Date()) {
    const userId = input.userId ?? actor.id;
    if (userId !== actor.id && !actor.canManage) throw new ForbiddenException('Você só pode marcar o seu próprio horário.');

    const course = input.course?.trim() || null;
    if (!!input.institutionId !== !!course) throw new BadRequestException('Informe a faculdade e o curso juntos, ou nenhum dos dois.');

    const user = await this.activeVolunteer(userId, input.organizationId);
    await this.validateSlot(input, userId, now);

    // Turno e "último programa usado" do voluntário do turno (inclusive quando o Admin marca por ele) na mesma transação
    const saved = await this.dataSource.transaction(async (manager) => {
      let institution: ScheduleInstitution | null = null;
      if (input.institutionId) {
        institution = await manager.getRepository(ScheduleInstitution).findOne({ where: { id: input.institutionId, organizationId: input.organizationId, isActive: true } });
        if (!institution) throw new BadRequestException(INSTITUTION_UNAVAILABLE);
      }
      const shifts = manager.getRepository(VolunteerShift);
      const shift = await shifts.save(
        shifts.create({
          organizationId: input.organizationId,
          userId,
          date: input.date,
          startTime: input.startTime,
          endTime: input.endTime,
          notes: input.notes?.trim() || null,
          institutionId: institution?.id ?? null,
          institutionName: institution?.name ?? null,
          course: institution ? course : null,
          cancelToken: randomUUID(),
          createdBy: actor.id,
          updatedBy: actor.id,
        }),
      );
      if (institution) await manager.update(User, userId, { institutionId: institution.id, course });
      return shift;
    });
    await this.realtime.publish(input.organizationId, 'shift.created', [saved.date], this.actorIdOf(actor));
    await this.mailService.sendShiftConfirmationEmail(user.email, user.fullName, saved);
    return saved;
  }

  /**
   * Troca dia e/ou horário (mesmas regras de marcar + 24h para o voluntário). Faculdade, curso e o link do e-mail continuam.
   * Mudou dia ou horário: o voluntário reagendando recebe o e-mail com o antigo e o novo e a equipe é avisada no sino;
   * a equipe mexendo no horário de outra pessoa manda o e-mail "a ONG alterou".
   */
  async update(id: string, organizationId: string, input: ShiftChangeInput, actor: ScheduleActor, now = new Date()) {
    const shift = await this.findActive(id, organizationId);
    this.assertCanChange(shift, actor, now);
    const next = {
      organizationId,
      date: input.date ?? shift.date,
      startTime: input.startTime,
      endTime: input.endTime,
      notes: input.notes === undefined ? shift.notes : input.notes?.trim() || null,
    };
    await this.validateSlot(next, shift.userId, now, shift.id);
    await this.shiftRepository.update(id, { date: next.date, startTime: next.startTime, endTime: next.endTime, notes: next.notes, updatedBy: actor.id });
    const updated = { ...shift, ...next };
    await this.realtime.publish(organizationId, 'shift.updated', [shift.date, next.date], this.actorIdOf(actor));

    const moved = shift.date !== next.date || shift.startTime !== next.startTime || shift.endTime !== next.endTime;
    if (moved) await this.afterReschedule(shift, updated, actor);
    return updated;
  }

  /** Horários futuros do próprio voluntário ("Meus horários" da LP), com `canChange` = ainda dá para reagendar/desmarcar. */
  async mine(userId: string, organizationId: string, now = new Date()) {
    const shifts = await this.shiftRepository.find({
      where: { userId, organizationId, cancelledAt: IsNull(), date: MoreThanOrEqual(todayInBrazil(now)) },
      order: { date: 'ASC', startTime: 'ASC' },
    });
    return shifts.filter((shift) => startsAt(shift.date, shift.startTime) > now).map((shift) => this.ownView(shift, now));
  }

  /** Link "Gerenciar agendamento" do e-mail: o horário com as opções (o token é o mesmo do antigo link "Desmarcar"). */
  async findByToken(cancelToken: string, now = new Date()) {
    const shift = await this.shiftRepository.findOne({ where: { cancelToken, cancelledAt: IsNull() } });
    if (!shift) throw new NotFoundException('Horário não encontrado ou já desmarcado.');
    const [user] = await this.dataSource.query('SELECT full_name AS name FROM users WHERE id = $1', [shift.userId]);
    return { ...this.ownView(shift, now), firstName: String(user?.name ?? '').trim().split(/\s+/)[0] || null };
  }

  /** Reagendar pelo link do e-mail: mesmas regras do voluntário (24h, horário de funcionamento, sem cruzar). */
  async rescheduleByToken(cancelToken: string, input: Required<Pick<ShiftChangeInput, 'date' | 'startTime' | 'endTime'>>, now = new Date()) {
    const shift = await this.shiftRepository.findOne({ where: { cancelToken, cancelledAt: IsNull() } });
    if (!shift) throw new NotFoundException('Horário não encontrado ou já desmarcado.');
    const updated = await this.update(shift.id, shift.organizationId, { date: input.date, startTime: input.startTime, endTime: input.endTime }, { id: shift.userId, canManage: false, public: true }, now);
    return this.ownView(updated, now);
  }

  async cancel(id: string, organizationId: string, actor: ScheduleActor, now = new Date()) {
    const shift = await this.findActive(id, organizationId);
    this.assertCanChange(shift, actor, now);
    const byVolunteer = shift.userId === actor.id;
    const reason = byVolunteer ? 'Desmarcado pelo voluntário' : 'Removido pela equipe';
    await this.shiftRepository.update(id, { cancelledAt: now, cancelReason: reason, updatedBy: actor.id });
    await this.realtime.publish(organizationId, 'shift.cancelled', [shift.date], this.actorIdOf(actor));
    await this.afterCancel(shift, byVolunteer);
    return { message: 'Horário desmarcado.' };
  }

  /** Link "Desmarcar" do e-mail de confirmação. */
  async cancelByToken(cancelToken: string, now = new Date()) {
    const shift = await this.shiftRepository.findOne({ where: { cancelToken, cancelledAt: IsNull() } });
    if (!shift) throw new NotFoundException('Horário não encontrado ou já desmarcado.');
    this.assertCanChange(shift, { id: shift.userId, canManage: false }, now);
    await this.shiftRepository.update(shift.id, { cancelledAt: now, cancelReason: 'Desmarcado pelo voluntário', updatedBy: shift.userId });
    await this.realtime.publish(shift.organizationId, 'shift.cancelled', [shift.date]);
    await this.afterCancel(shift, true);
    return { message: 'Horário desmarcado.', date: shift.date, startTime: shift.startTime, endTime: shift.endTime };
  }

  /** Tranca o dia: ninguém marca; quem estava marcado é desmarcado e avisado por e-mail. */
  async lock(organizationId: string, date: string, message: string, actorId: string, now = new Date()) {
    if (await this.lockRepository.findOne({ where: { organizationId, date } })) throw new ConflictException('Esse dia já está trancado.');
    const lock = await this.lockRepository.save(this.lockRepository.create({ organizationId, date, message: message.trim(), createdBy: actorId }));

    const shifts = await this.shiftRepository.find({ where: { organizationId, date, cancelledAt: IsNull() }, relations: { user: true } });
    for (const shift of shifts) {
      await this.shiftRepository.update(shift.id, { cancelledAt: now, cancelReason: `Dia trancado: ${lock.message}`, updatedBy: actorId });
      if (shift.user?.email) await this.mailService.sendShiftCancelledByLockEmail(shift.user.email, shift.user.fullName, shift, lock.message);
    }
    if (shifts.length) await this.realtime.publish(organizationId, 'shift.cancelled', [date], actorId);
    await this.realtime.publish(organizationId, 'lock.created', [date], actorId);
    return { ...lock, cancelledShifts: shifts.length };
  }

  async unlock(id: string, organizationId: string, actorId?: string) {
    const lock = await this.lockRepository.findOne({ where: { id, organizationId } });
    if (!lock) throw new NotFoundException('Dia trancado não encontrado.');
    await this.lockRepository.delete(id);
    await this.realtime.publish(organizationId, 'lock.removed', [lock.date], actorId);
    return { message: 'Dia liberado.' };
  }

  /** Voluntários ativos da organização (select de "marcar por" de quem gerencia a agenda), com o último programa usado para o prefill. */
  async volunteers(organizationId: string) {
    const [users, activeInstitutions] = await Promise.all([
      this.userRepository.find({
        where: { organizationId, isApproved: true, isActive: true },
        select: { id: true, fullName: true, institutionId: true, course: true },
        order: { fullName: 'ASC' },
      }),
      this.dataSource.getRepository(ScheduleInstitution).find({ where: { organizationId, isActive: true }, select: { id: true } }),
    ]);
    const active = new Set(activeInstitutions.map((institution) => institution.id));
    // Faculdade guardada inativa: só o curso vem preenchido (D-10)
    return users.map(({ id, fullName, institutionId, course }) => ({ id, fullName, institutionId: institutionId && active.has(institutionId) ? institutionId : null, course: course ?? null }));
  }

  /** Último programa usado pelo usuário logado (prefill do painel); mesma regra do verify da LP (D-10). */
  async myProgram(userId: string) {
    const user = await this.userRepository.findOne({ where: { id: userId }, relations: { institution: true } });
    return user ? programOf(user) : null;
  }

  /** Visão do próprio voluntário (LP): sem nome, com faculdade/curso e `canChange` (24h). */
  ownView(shift: VolunteerShift, now = new Date()) {
    return {
      id: shift.id,
      date: shift.date,
      startTime: shift.startTime,
      endTime: shift.endTime,
      notes: shift.notes ?? null,
      institutionName: shift.institutionName ?? null,
      course: shift.course ?? null,
      canChange: canChangeShift(shift, now),
    };
  }

  /** E-mail e sino depois de reagendar (falha de envio só vai para o log: a troca já foi gravada). */
  private async afterReschedule(before: VolunteerShift, after: VolunteerShift, actor: ScheduleActor) {
    const user = await this.userRepository.findOne({ where: { id: before.userId } });
    const byVolunteer = before.userId === actor.id;
    if (user?.email) {
      if (byVolunteer) await this.mailService.sendShiftRescheduledEmail(user.email, user.fullName, before, after);
      else await this.mailService.sendShiftChangedByTeamEmail(user.email, user.fullName, before, after);
    }
    if (byVolunteer) await this.notifier.shiftRescheduled(before.organizationId, before.userId, before.id, before, after);
  }

  /** Confirmação para quem desmarcou e sino da equipe; removido pela equipe: e-mail avisando o voluntário. */
  private async afterCancel(shift: VolunteerShift, byVolunteer: boolean) {
    const user = await this.userRepository.findOne({ where: { id: shift.userId } });
    if (user?.email) {
      if (byVolunteer) await this.mailService.sendShiftCancelledEmail(user.email, user.fullName, shift);
      else await this.mailService.sendShiftCancelledByTeamEmail(user.email, user.fullName, shift);
    }
    if (byVolunteer) await this.notifier.shiftCancelled(shift.organizationId, shift.userId, shift);
  }

  private actorIdOf(actor: ScheduleActor) {
    return actor.public ? undefined : actor.id;
  }

  private async activeVolunteer(userId: string, organizationId: string) {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user || user.organizationId !== organizationId || !user.isApproved || !user.isActive) {
      throw new ForbiddenException('Só voluntários ativos marcam na agenda.');
    }
    return user;
  }

  private async findActive(id: string, organizationId: string) {
    const shift = await this.shiftRepository.findOne({ where: { id, organizationId, cancelledAt: IsNull() } });
    if (!shift) throw new NotFoundException('Horário não encontrado ou já desmarcado.');
    return shift;
  }

  private assertCanChange(shift: VolunteerShift, actor: ScheduleActor, now: Date) {
    if (actor.canManage) return;
    if (shift.userId !== actor.id) throw new ForbiddenException('Você só pode alterar o seu próprio horário.');
    if (!canChangeShift(shift, now)) throw new ForbiddenException(TOO_LATE);
  }

  private async validateSlot(slot: { organizationId: string; date: string; startTime: string; endTime: string }, userId: string, now: Date, ignoreId?: string) {
    const { isOpen, open, close } = await this.hours.forDate(slot.organizationId, slot.date);
    if (!isOpen) throw new BadRequestException('O abrigo não abre neste dia da semana. Escolha outro dia.');
    if (slot.startTime < open || slot.endTime > close || slot.startTime > close) {
      throw new BadRequestException(`Neste dia, escolha um horário entre ${open} e ${close}.`);
    }
    if (slot.endTime <= slot.startTime) throw new BadRequestException('O fim precisa ser depois do início.');

    const today = todayInBrazil(now);
    if (slot.date <= today) throw new BadRequestException('Marque a partir de amanhã.');
    if (slot.date > addDays(today, MAX_DAYS_AHEAD)) throw new BadRequestException(`Dá para marcar até ${MAX_DAYS_AHEAD} dias à frente.`);

    const lock = await this.lockRepository.findOne({ where: { organizationId: slot.organizationId, date: slot.date } });
    if (lock) throw new BadRequestException(`Dia trancado: ${lock.message}`);

    const sameDay = await this.shiftRepository.find({ where: { userId, date: slot.date, cancelledAt: IsNull() } });
    if (sameDay.some((other) => other.id !== ignoreId && overlaps(other, slot))) {
      throw new ConflictException('Você já tem um horário nesse dia que cruza com este.');
    }
  }
}
