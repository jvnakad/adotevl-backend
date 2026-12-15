import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AccessLevel, Screen } from '../access/access';
import { NotificationService } from '../notification/notification.service';
import { formatDateBR } from './schedule-time';

export const SCHEDULE_NOTIFICATION = {
  SHIFT_CANCELLED: 'SCHEDULE_SHIFT_CANCELLED',
  SHIFT_RESCHEDULED: 'SCHEDULE_SHIFT_RESCHEDULED',
} as const;

type Slot = { date: string; startTime: string; endTime: string };
const slotLabel = (slot: Slot) => `${formatDateBR(slot.date)}, ${slot.startTime}–${slot.endTime}`;

/**
 * Sino de quem cuida da agenda (equipe Admin ou Agenda: Editar) quando o próprio voluntário desmarca ou reagenda,
 * pela LP, pelo link do e-mail ou pelo painel. Quem agiu nunca é avisado. Sempre depois do commit; falha nunca derruba a ação.
 */
@Injectable()
export class ScheduleNotifier {
  private readonly logger = new Logger(ScheduleNotifier.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly notifications: NotificationService,
  ) {}

  shiftCancelled(organizationId: string, volunteerId: string, shift: Slot & { id: string }) {
    return this.run('shiftCancelled', async () => {
      const { name, recipients } = await this.context(organizationId, volunteerId);
      await this.notifications.notifyMany(
        recipients.map((userId) => ({
          userId,
          organizationId,
          type: SCHEDULE_NOTIFICATION.SHIFT_CANCELLED,
          title: `${name} desmarcou o voluntariado de ${formatDateBR(shift.date)}`,
          body: `Horário desmarcado: ${slotLabel(shift)}.`,
          link: `/agenda?date=${shift.date}`,
          metadata: { shiftId: shift.id, volunteerId, date: shift.date },
        })),
      );
    });
  }

  shiftRescheduled(organizationId: string, volunteerId: string, shiftId: string, before: Slot, after: Slot) {
    return this.run('shiftRescheduled', async () => {
      const { name, recipients } = await this.context(organizationId, volunteerId);
      await this.notifications.notifyMany(
        recipients.map((userId) => ({
          userId,
          organizationId,
          type: SCHEDULE_NOTIFICATION.SHIFT_RESCHEDULED,
          title: `${name} reagendou o voluntariado de ${formatDateBR(before.date)}`,
          body: `De ${slotLabel(before)} para ${slotLabel(after)}.`,
          link: `/agenda?date=${after.date}`,
          metadata: { shiftId, volunteerId, fromDate: before.date, toDate: after.date },
        })),
      );
    });
  }

  /** Quem gerencia a agenda na organização (ativo, com equipe ativa), menos o próprio voluntário. */
  private async context(organizationId: string, volunteerId: string) {
    const [volunteer] = await this.dataSource.query(`SELECT full_name AS name FROM users WHERE id = $1`, [volunteerId]);
    const rows: { id: string }[] = await this.dataSource.query(
      `SELECT DISTINCT u.id
         FROM users u
         JOIN volunteers v ON v.user_id = u.id AND v.is_active = true
         JOIN teams t ON t.id = v.team_id AND t.is_active = true
         LEFT JOIN team_permissions p ON p.team_id = t.id AND p.screen = $2 AND p.level = $3
        WHERE u.organization_id = $1 AND u."isActive" = true AND (t.is_admin = true OR p.id IS NOT NULL)`,
      [organizationId, Screen.SCHEDULE, AccessLevel.EDIT],
    );
    return { name: (volunteer?.name as string)?.trim() || 'Um voluntário', recipients: rows.map((row) => row.id).filter((id) => id !== volunteerId) };
  }

  private async run(name: string, action: () => Promise<void>) {
    try {
      await action();
    } catch (error) {
      this.logger.error(`Falha nas notificações da agenda (${name}): ${(error as Error).message}`);
    }
  }
}
