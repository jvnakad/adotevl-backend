import { PET_STATUS_OPTIONS } from './pet-catalog';
import { PetStatus } from './pet.entity';

describe('PET_STATUS_OPTIONS', () => {
  it('traz todo status do enum, na ordem, com rótulo e cor do selo', () => {
    expect(PET_STATUS_OPTIONS.map((option) => option.value)).toEqual(Object.values(PetStatus));
    expect(PET_STATUS_OPTIONS).toContainEqual({ value: PetStatus.EM_TRATAMENTO, label: 'Em tratamento', tone: 'error' });
    expect(PET_STATUS_OPTIONS).toContainEqual({ value: PetStatus.INDISPONIVEL, label: 'Indisponível', tone: 'light' });
    for (const option of PET_STATUS_OPTIONS) expect(option.label).toBeTruthy();
  });
});
