import { MedicalReminderService, MEDICAL_REMINDER_TYPE, stageWindow } from './medical-reminder.service';

// 15/12/2026 10:00 em Brasília
const NOW = new Date('2026-12-15T13:00:00Z');

const record = (overrides: Record<string, unknown> = {}) => ({
  id: 'r1',
  type: 'VACINA',
  description: 'V10',
  nextDate: '2026-12-22',
  petId: 'p1',
  petName: 'Thor',
  organizationId: 'org-1',
  ...overrides,
});

/** dataSource.query falso: responde pela primeira palavra da SQL. */
function fakeDataSource(opts: { due?: Record<number, unknown[]>; claimed?: boolean; recipients?: string[] } = {}) {
  const query = jest.fn(async (sql: string, params: unknown[]) => {
    if (sql.includes('FROM medical_records')) return opts.due?.[params[2] as number] ?? [];
    if (sql.includes('INSERT INTO medical_reminders')) return opts.claimed === false ? [] : [{ id: 'm1' }];
    if (sql.includes('FROM users')) return (opts.recipients ?? ['u1', 'u2']).map((id) => ({ id }));
    throw new Error(`SQL inesperada: ${sql}`);
  });
  return { query };
}

describe('MedicalReminderService', () => {
  let notifications: { notifyMany: jest.Mock };

  beforeEach(() => {
    notifications = { notifyMany: jest.fn(async () => undefined) };
  });

  it('janela de cada etapa: até 3 dias de folga antes da etapa', () => {
    expect(stageWindow('2026-12-15', 30)).toEqual({ from: '2027-01-11', to: '2027-01-14' });
    expect(stageWindow('2026-12-15', 7)).toEqual({ from: '2026-12-19', to: '2026-12-22' });
  });

  it('busca as duas etapas com a janela do dia de Brasília e a etapa como parâmetro', async () => {
    const dataSource = fakeDataSource();
    await new MedicalReminderService(dataSource as any, notifications as any).run(NOW);

    const searches = dataSource.query.mock.calls.filter(([sql]) => sql.includes('FROM medical_records'));
    expect(searches.map(([, params]) => params)).toEqual([
      ['2027-01-11', '2027-01-14', 30],
      ['2026-12-19', '2026-12-22', 7],
    ]);
    // Pet adotado ou inativo e registro removido ficam de fora
    expect(searches[0][0]).toMatch(/p\.status IS DISTINCT FROM 'ADOTADO'/);
    expect(searches[0][0]).toMatch(/p\.status IS DISTINCT FROM 'INDISPONIVEL'/);
    expect(searches[0][0]).toMatch(/r\.is_active = true AND p\.is_active = true/);
    expect(notifications.notifyMany).not.toHaveBeenCalled();
  });

  it('avisa quem edita o Prontuário com tipo, link do histórico do pet e dias que faltam', async () => {
    const dataSource = fakeDataSource({ due: { 7: [record()] } });
    const sent = await new MedicalReminderService(dataSource as any, notifications as any).run(NOW);

    expect(sent).toBe(1);
    expect(notifications.notifyMany).toHaveBeenCalledWith([
      expect.objectContaining({ userId: 'u1', organizationId: 'org-1', type: MEDICAL_REMINDER_TYPE, link: '/pets?prontuario=p1' }),
      expect.objectContaining({ userId: 'u2' }),
    ]);
    const [first] = notifications.notifyMany.mock.calls[0][0];
    expect(first.title).toBe('Thor: vacina em 7 dias (22/12/2026)');
    expect(first.body).toBe('Vacina: V10. Próxima data 22/12/2026.');
    expect(first.metadata).toEqual({ medicalRecordId: 'r1', petId: 'p1', recordType: 'VACINA', nextDate: '2026-12-22', daysBefore: 7, daysLeft: 7 });
    const recipientsSql = dataSource.query.mock.calls.find(([sql]) => sql.includes('FROM users'));
    expect(recipientsSql[1]).toEqual(['org-1', 'MEDICAL_RECORDS', 'EDIT']);
  });

  it('com a rotina atrasada, conta os dias que faltam de verdade', async () => {
    const dataSource = fakeDataSource({ due: { 7: [record({ nextDate: '2026-12-20', type: 'CONSULTA' })] } });
    await new MedicalReminderService(dataSource as any, notifications as any).run(NOW);

    expect(notifications.notifyMany.mock.calls[0][0][0].title).toBe('Thor: consulta em 5 dias (20/12/2026)');
  });

  it('etapa já gravada (outra instância ou passada) não avisa de novo', async () => {
    const dataSource = fakeDataSource({ due: { 30: [record({ nextDate: '2027-01-14' })] }, claimed: false });
    const sent = await new MedicalReminderService(dataSource as any, notifications as any).run(NOW);

    expect(sent).toBe(0);
    expect(notifications.notifyMany).not.toHaveBeenCalled();
  });

  it('busca os destinatários uma vez por organização na mesma passada', async () => {
    const dataSource = fakeDataSource({ due: { 30: [record({ id: 'r2', nextDate: '2027-01-14' })], 7: [record(), record({ id: 'r3', organizationId: 'org-2' })] } });
    const sent = await new MedicalReminderService(dataSource as any, notifications as any).run(NOW);

    expect(sent).toBe(3);
    const recipientQueries = dataSource.query.mock.calls.filter(([sql]) => sql.includes('FROM users')).map(([, params]) => params[0]);
    expect(recipientQueries).toEqual(['org-1', 'org-2']);
  });

  it('não começa outra passada enquanto uma está rodando', async () => {
    let open: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const dataSource = { query: jest.fn(async () => { await gate; return []; }) };
    const service = new MedicalReminderService(dataSource as any, notifications as any);

    const first = service.run(NOW);
    expect(await service.run(NOW)).toBe(0);
    open();
    expect(await first).toBe(0);
    // Só a primeira passada consultou (2 etapas)
    expect(dataSource.query).toHaveBeenCalledTimes(2);
  });

  it('não liga o relógio em NODE_ENV=test', () => {
    const spy = jest.spyOn(global, 'setInterval');
    new MedicalReminderService({} as any, notifications as any).onApplicationBootstrap();

    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
