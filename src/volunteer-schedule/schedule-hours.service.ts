import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { ScheduleHours } from './schedule-hours.entity';
import { DEFAULT_SCHEDULE_HOURS, ScheduleDayHours, scheduleHoursFor } from './schedule-time';
import { ScheduleRealtimeService } from './schedule-realtime.service';

const WEEKDAY_NAMES = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

/** Funcionamento do abrigo por dia da semana, editável pela equipe. Vale para o painel e para a LP. */
@Injectable()
export class ScheduleHoursService {
  constructor(
    @InjectRepository(ScheduleHours)
    private readonly hoursRepository: Repository<ScheduleHours>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly realtime: ScheduleRealtimeService,
  ) {}

  /** Os 7 dias (domingo a sábado); dia sem linha usa o padrão */
  async week(organizationId: string): Promise<ScheduleDayHours[]> {
    const rows = await this.hoursRepository.find({ where: { organizationId } });
    return DEFAULT_SCHEDULE_HOURS.map((fallback) => {
      const row = rows.find((item) => item.weekday === fallback.weekday);
      return row ? { weekday: row.weekday, isOpen: row.isOpen, open: row.open, close: row.close } : { ...fallback };
    });
  }

  async forDate(organizationId: string, date: string) {
    return scheduleHoursFor(date, await this.week(organizationId));
  }

  /**
   * Substitui a semana inteira. Horários já marcados fora do novo funcionamento continuam (a equipe decide o que fazer);
   * só marcações e reagendamentos novos seguem a regra nova.
   */
  async update(organizationId: string, days: ScheduleDayHours[], actorId: string) {
    const weekdays = days.map((day) => day.weekday);
    if (days.length !== 7 || new Set(weekdays).size !== 7) throw new BadRequestException('Envie os 7 dias da semana, um de cada.');
    for (const day of days) {
      if (day.isOpen && day.open >= day.close) {
        throw new BadRequestException(`Na ${WEEKDAY_NAMES[day.weekday]}, o fechamento precisa ser depois da abertura.`);
      }
    }

    await this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(ScheduleHours);
      const existing = await repository.find({ where: { organizationId } });
      for (const day of days) {
        const row = existing.find((item) => item.weekday === day.weekday) ?? repository.create({ organizationId, weekday: day.weekday });
        // Dia fechado guarda o último horário para reabrir igual
        Object.assign(row, { isOpen: day.isOpen, open: day.open, close: day.close, updatedBy: actorId });
        await repository.save(row);
      }
    });

    await this.realtime.publish(organizationId, 'hours.changed', [], actorId);
    return this.week(organizationId);
  }
}
