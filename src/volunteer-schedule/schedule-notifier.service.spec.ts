import { ScheduleNotifier, SCHEDULE_NOTIFICATION } from './schedule-notifier.service';

describe('ScheduleNotifier', () => {
  let query: jest.Mock;
  let notifications: { notifyMany: jest.Mock };
  let notifier: ScheduleNotifier;

  const before = { date: '2026-10-20', startTime: '09:00', endTime: '14:00' };
  const after = { date: '2026-10-22', startTime: '13:00', endTime: '15:00' };

  beforeEach(() => {
    // 1ª consulta: nome do voluntário; 2ª: quem gerencia a agenda (inclui o próprio, que precisa sair)
    query = jest.fn().mockResolvedValueOnce([{ name: 'Isa Kaori' }]).mockResolvedValueOnce([{ id: 'u-admin' }, { id: 'u-agenda' }, { id: 'u1' }]);
    notifications = { notifyMany: jest.fn() };
    notifier = new ScheduleNotifier({ query } as any, notifications as any);
  });

  it('desmarcou: avisa quem gerencia a agenda (Admin ou Agenda: Editar), nunca o próprio voluntário', async () => {
    await notifier.shiftCancelled('org-1', 'u1', { id: 's1', ...before });

    expect(query.mock.calls[1][1]).toEqual(['org-1', 'SCHEDULE', 'EDIT']);
    const sent = notifications.notifyMany.mock.calls[0][0];
    expect(sent.map((item) => item.userId)).toEqual(['u-admin', 'u-agenda']);
    expect(sent[0]).toEqual(
      expect.objectContaining({
        organizationId: 'org-1',
        type: SCHEDULE_NOTIFICATION.SHIFT_CANCELLED,
        title: 'Isa Kaori desmarcou o voluntariado de 20/10/2026',
        body: 'Horário desmarcado: 20/10/2026, 09:00–14:00.',
        link: '/agenda?date=2026-10-20',
      }),
    );
  });

  it('reagendou: título com o dia antigo e corpo com o antigo e o novo', async () => {
    await notifier.shiftRescheduled('org-1', 'u1', 's1', before, after);

    const [first] = notifications.notifyMany.mock.calls[0][0];
    expect(first).toEqual(
      expect.objectContaining({
        type: SCHEDULE_NOTIFICATION.SHIFT_RESCHEDULED,
        title: 'Isa Kaori reagendou o voluntariado de 20/10/2026',
        body: 'De 20/10/2026, 09:00–14:00 para 22/10/2026, 13:00–15:00.',
        link: '/agenda?date=2026-10-22',
        metadata: { shiftId: 's1', volunteerId: 'u1', fromDate: '2026-10-20', toDate: '2026-10-22' },
      }),
    );
  });

  it('falha ao buscar ou notificar não derruba a ação', async () => {
    query.mockReset().mockRejectedValue(new Error('banco fora'));

    await expect(notifier.shiftCancelled('org-1', 'u1', { id: 's1', ...before })).resolves.toBeUndefined();
    expect(notifications.notifyMany).not.toHaveBeenCalled();
  });
});
