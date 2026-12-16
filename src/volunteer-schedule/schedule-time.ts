// Regras de horário da agenda de voluntariado (fuso de Brasília, sem horário de verão desde 2019).

/** Funcionamento padrão do abrigo (enquanto a equipe não editar): seg a sex 08:00–16:00; sáb e dom 13:00–16:00 */
export const SCHEDULE_WEEKDAY_HOURS = { open: '08:00', close: '16:00' } as const;
export const SCHEDULE_WEEKEND_HOURS = { open: '13:00', close: '16:00' } as const;

/** Um dia da semana do funcionamento (0 = domingo ... 6 = sábado) */
export interface ScheduleDayHours {
  weekday: number;
  isOpen: boolean;
  open: string;
  close: string;
}

export const DEFAULT_SCHEDULE_HOURS: ScheduleDayHours[] = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
  weekday,
  isOpen: true,
  ...(weekday === 0 || weekday === 6 ? SCHEDULE_WEEKEND_HOURS : SCHEDULE_WEEKDAY_HOURS),
}));
export const MAX_DAYS_AHEAD = 60;
export const CANCEL_MIN_HOURS = 24;

/** 'HH:MM' em passos de 30 min */
export const TIME_PATTERN = /^([01]\d|2[0-3]):(00|30)$/;
export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export const todayInBrazil = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

/** Soma dias a 'YYYY-MM-DD' (meio-dia UTC: sem risco de virar o dia) */
export function addDays(date: string, days: number) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** Instante em que o turno começa (horário de Brasília) */
export const startsAt = (date: string, time: string) => new Date(`${date}T${time}:00-03:00`);

/** Voluntário só altera ou desmarca o próprio horário até 24h antes do início */
export const canChangeShift = (shift: { date: string; startTime: string }, now = new Date()) =>
  (startsAt(shift.date, shift.startTime).getTime() - now.getTime()) / 3_600_000 >= CANCEL_MIN_HOURS;

/** Dia da semana de 'YYYY-MM-DD' (0 = domingo; meio-dia UTC: sem risco de virar o dia) */
export const weekdayOf = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();

/** Sábado ou domingo */
export function isWeekend(date: string) {
  const weekday = weekdayOf(date);
  return weekday === 0 || weekday === 6;
}

/** Funcionamento do dia na semana da organização (padrão se a semana não tiver o dia) */
export const scheduleHoursFor = (date: string, week: ScheduleDayHours[] = DEFAULT_SCHEDULE_HOURS) => {
  const weekday = weekdayOf(date);
  return week.find((day) => day.weekday === weekday) ?? DEFAULT_SCHEDULE_HOURS[weekday];
};

/** Primeiro e último dia de 'YYYY-MM' */
export function monthRange(month: string) {
  const [year, monthNumber] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, '0')}` };
}

/** '2026-10-06' -> '06/10/2026' */
export const formatDateBR = (date: string) => date.split('-').reverse().join('/');

/** Coluna `date` do Postgres: o driver devolve Date à meia-noite local; aqui fica sempre 'YYYY-MM-DD'. */
export const dateColumnTransformer = {
  to: (value: string) => value,
  from: (value: string | Date | null) => {
    if (!value || typeof value === 'string') return value;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  },
};
