import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AccessLevel, Screen } from '../access/access';
import { NotificationService } from '../notification/notification.service';
import { addDays, formatDateBR, todayInBrazil } from '../volunteer-schedule/schedule-time';
import { MedicalRecordType } from './medical-record.entity';

export const MEDICAL_REMINDER_TYPE = 'MEDICAL_REMINDER';

/** Etapas do lembrete, em dias antes da próxima data. */
export const MEDICAL_REMINDER_STAGES = [30, 7] as const;

/**
 * Folga para a rotina que ficou parada (deploy, API fora do ar): a etapa de 30 dias ainda sai até 27 dias antes,
 * a de 7 até 4. Mais que isso não: registro novo com a data já perto não gera aviso velho.
 */
export const MEDICAL_REMINDER_CATCH_UP_DAYS = 3;

/** De hora em hora: o dia vira à meia-noite de Brasília e a primeira passada do dia manda os avisos. */
const INTERVAL_MS = 60 * 60 * 1000;
/** Primeira passada logo depois de subir, sem disputar o boot. */
const FIRST_RUN_MS = 60 * 1000;

const TYPE_LABELS: Record<string, string> = {
  [MedicalRecordType.CONSULTA]: 'Consulta',
  [MedicalRecordType.VACINA]: 'Vacina',
  [MedicalRecordType.MEDICACAO]: 'Medicação',
  [MedicalRecordType.EXAME]: 'Exame',
  [MedicalRecordType.PROCEDIMENTO]: 'Procedimento',
};

interface DueRecord {
  id: string;
  type: string;
  description: string;
  nextDate: string;
  petId: string;
  petName: string;
  organizationId: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const dayNumber = (date: string) => {
  const [year, month, day] = date.split('-').map(Number);
  return Date.UTC(year, month - 1, day) / DAY_MS;
};
const daysBetween = (from: string, to: string) => Math.round(dayNumber(to) - dayNumber(from));

/** Janela de próximas datas de cada etapa: [hoje + etapa − folga, hoje + etapa]. */
export function stageWindow(today: string, daysBefore: number) {
  return { from: addDays(today, daysBefore - MEDICAL_REMINDER_CATCH_UP_DAYS), to: addDays(today, daysBefore) };
}

/**
 * Lembretes de prontuário no sino (vacinas, consultas, medicações...): 30 e 7 dias antes da próxima data, para quem
 * pode editar o Prontuário (equipe Admin ou Prontuário: Editar). Pet inativo ou Adotado não gera aviso.
 * Desligado em `NODE_ENV=test` e com `MEDICAL_REMINDERS_DISABLED=true`; `run` também é chamado direto nos testes.
 */
@Injectable()
export class MedicalReminderService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(MedicalReminderService.name);
  private timers: NodeJS.Timeout[] = [];
  private running = false;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly notifications: NotificationService,
  ) {}

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test' || process.env.MEDICAL_REMINDERS_DISABLED === 'true') return;
    const tick = () => void this.run().catch((error) => this.logger.error(`Falha nos lembretes do prontuário: ${(error as Error).message}`));
    this.timers.push(setTimeout(tick, FIRST_RUN_MS).unref(), setInterval(tick, INTERVAL_MS).unref());
  }

  onModuleDestroy() {
    this.timers.forEach((timer) => clearTimeout(timer));
    this.timers = [];
  }

  /** Uma passada: devolve quantos lembretes (registro + etapa) saíram. Passada em andamento: não começa outra. */
  async run(now = new Date()) {
    if (this.running) return 0;
    this.running = true;
    try {
      const today = todayInBrazil(now);
      const recipientsByOrg = new Map<string, string[]>();
      let sent = 0;
      for (const daysBefore of MEDICAL_REMINDER_STAGES) {
        for (const record of await this.dueRecords(today, daysBefore)) {
          // Quem grava a etapa avisa; outra instância (ou passada) que chegar junto não insere e não repete o aviso
          if (!(await this.claim(record, daysBefore))) continue;
          if (!recipientsByOrg.has(record.organizationId)) recipientsByOrg.set(record.organizationId, await this.recipients(record.organizationId));
          await this.notify(record, recipientsByOrg.get(record.organizationId), today, daysBefore);
          sent++;
        }
      }
      if (sent) this.logger.log(`${sent} lembrete(s) do prontuário enviado(s).`);
      return sent;
    } finally {
      this.running = false;
    }
  }

  private dueRecords(today: string, daysBefore: number): Promise<DueRecord[]> {
    const { from, to } = stageWindow(today, daysBefore);
    return this.dataSource.query(
      `SELECT r.id, r.type, r.description, r.next_date::text AS "nextDate", p.id AS "petId", p.name AS "petName", p.organization_id AS "organizationId"
         FROM medical_records r
         JOIN pets p ON p.id = r.pet_id
        WHERE r.is_active = true AND p.is_active = true AND p.status IS DISTINCT FROM 'ADOTADO'
          AND r.next_date BETWEEN $1::date AND $2::date
          AND NOT EXISTS (
            SELECT 1 FROM medical_reminders m
             WHERE m.medical_record_id = r.id AND m.next_date = r.next_date AND m.days_before = $3)
        ORDER BY r.next_date, p.name`,
      [from, to, daysBefore],
    );
  }

  private async claim(record: DueRecord, daysBefore: number) {
    const rows = await this.dataSource.query(
      `INSERT INTO medical_reminders (medical_record_id, organization_id, next_date, days_before)
       VALUES ($1, $2, $3::date, $4)
       ON CONFLICT (medical_record_id, next_date, days_before) DO NOTHING
       RETURNING id`,
      [record.id, record.organizationId, record.nextDate, daysBefore],
    );
    return rows.length > 0;
  }

  /** Quem edita o Prontuário na organização (ativo, com equipe ativa). */
  private async recipients(organizationId: string): Promise<string[]> {
    const rows: { id: string }[] = await this.dataSource.query(
      `SELECT DISTINCT u.id
         FROM users u
         JOIN volunteers v ON v.user_id = u.id AND v.is_active = true
         JOIN teams t ON t.id = v.team_id AND t.is_active = true
         LEFT JOIN team_permissions p ON p.team_id = t.id AND p.screen = $2 AND p.level = $3
        WHERE u.organization_id = $1 AND u."isActive" = true AND (t.is_admin = true OR p.id IS NOT NULL)`,
      [organizationId, Screen.MEDICAL_RECORDS, AccessLevel.EDIT],
    );
    return rows.map((row) => row.id);
  }

  private notify(record: DueRecord, recipients: string[], today: string, daysBefore: number) {
    const daysLeft = daysBetween(today, record.nextDate);
    const label = TYPE_LABELS[record.type] ?? 'Prontuário';
    const when = daysLeft === 1 ? '1 dia' : `${daysLeft} dias`;
    const date = formatDateBR(record.nextDate);
    return this.notifications.notifyMany(
      recipients.map((userId) => ({
        userId,
        organizationId: record.organizationId,
        type: MEDICAL_REMINDER_TYPE,
        title: `${record.petName}: ${label.toLowerCase()} em ${when} (${date})`,
        body: `${label}: ${record.description}. Próxima data ${date}.`,
        link: `/pets?prontuario=${record.petId}`,
        metadata: { medicalRecordId: record.id, petId: record.petId, recordType: record.type, nextDate: record.nextDate, daysBefore, daysLeft },
      })),
    );
  }
}
