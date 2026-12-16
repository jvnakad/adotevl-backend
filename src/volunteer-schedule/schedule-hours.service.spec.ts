import { BadRequestException } from '@nestjs/common';
import { ScheduleHoursService } from './schedule-hours.service';
import { createMockRepository, MockRepository } from '../testing/mock-repository';
import { DEFAULT_SCHEDULE_HOURS } from './schedule-time';

describe('ScheduleHoursService', () => {
  let repo: MockRepository;
  let realtime: { publish: jest.Mock };
  let service: ScheduleHoursService;

  const week = (over: Record<number, Partial<{ isOpen: boolean; open: string; close: string }>> = {}) =>
    DEFAULT_SCHEDULE_HOURS.map((day) => ({ ...day, ...over[day.weekday] }));

  beforeEach(() => {
    repo = createMockRepository();
    repo.find.mockResolvedValue([]);
    realtime = { publish: jest.fn() };
    const dataSource = { transaction: jest.fn((callback) => callback({ getRepository: () => repo })) };
    service = new ScheduleHoursService(repo as any, dataSource as any, realtime as any);
  });

  it('sem nada gravado devolve o funcionamento padrão (seg–sex 08–16, sáb e dom 13–16)', async () => {
    const result = await service.week('org-1');
    expect(result).toHaveLength(7);
    expect(result[1]).toEqual({ weekday: 1, isOpen: true, open: '08:00', close: '16:00' });
    expect(result[0]).toEqual({ weekday: 0, isOpen: true, open: '13:00', close: '16:00' });
    expect(repo.find).toHaveBeenCalledWith({ where: { organizationId: 'org-1' } });
  });

  it('dia gravado substitui o padrão; os outros continuam no padrão', async () => {
    repo.find.mockResolvedValue([{ weekday: 6, isOpen: false, open: '09:00', close: '12:00' }]);
    const result = await service.week('org-1');
    expect(result[6]).toEqual({ weekday: 6, isOpen: false, open: '09:00', close: '12:00' });
    expect(result[5]).toEqual({ weekday: 5, isOpen: true, open: '08:00', close: '16:00' });
    await expect(service.forDate('org-1', '2026-10-24')).resolves.toMatchObject({ isOpen: false });
  });

  it('salva os 7 dias, atualiza o que já existe e avisa o painel em tempo real', async () => {
    repo.find.mockResolvedValueOnce([{ id: 'h1', organizationId: 'org-1', weekday: 1, isOpen: true, open: '08:00', close: '16:00' }]);
    await service.update('org-1', week({ 1: { open: '09:00', close: '17:00' }, 0: { isOpen: false } }), 'u-admin');

    expect(repo.save).toHaveBeenCalledTimes(7);
    expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({ id: 'h1', weekday: 1, open: '09:00', close: '17:00', updatedBy: 'u-admin' }));
    expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({ organizationId: 'org-1', weekday: 0, isOpen: false }));
    expect(realtime.publish).toHaveBeenCalledWith('org-1', 'hours.changed', [], 'u-admin');
  });

  it('recusa semana incompleta, dia repetido e fechamento antes da abertura', async () => {
    await expect(service.update('org-1', week().slice(0, 6), 'u1')).rejects.toThrow(new BadRequestException('Envie os 7 dias da semana, um de cada.'));
    const repeated = week();
    repeated[6] = { ...repeated[6], weekday: 5 };
    await expect(service.update('org-1', repeated, 'u1')).rejects.toThrow(new BadRequestException('Envie os 7 dias da semana, um de cada.'));
    await expect(service.update('org-1', week({ 3: { open: '16:00', close: '16:00' } }), 'u1')).rejects.toThrow(new BadRequestException('Na quarta, o fechamento precisa ser depois da abertura.'));
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('dia fechado não exige horário válido entre abertura e fechamento', async () => {
    await expect(service.update('org-1', week({ 0: { isOpen: false, open: '16:00', close: '13:00' } }), 'u1')).resolves.toHaveLength(7);
  });
});
