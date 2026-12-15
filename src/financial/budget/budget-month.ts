/** Mês da planilha: 'AAAA-MM' (de 2000 a 2099). */
export const BUDGET_MONTH_PATTERN = /^20\d{2}-(0[1-9]|1[0-2])$/;
export const BUDGET_MONTH_MESSAGE = 'Mês deve estar no formato AAAA-MM.';

/** Valor de um item: maior que zero e até 1 milhão, com no máximo 2 casas. */
export const BUDGET_AMOUNT_MAX = 1_000_000;

/** Categorias com que toda organização começa (as da planilha que a ONG já usava). Depois a equipe edita. */
export const DEFAULT_BUDGET_CATEGORIES = ['Funcionamento do abrigo', 'Hotel', 'Alimentação', 'Veterinário', 'Outros'];

/** Soma em centavos: decimal do Postgres chega como texto e soma de float erra centavo. */
export const toCents = (value: string | number) => Math.round(Number(value) * 100);
export const fromCents = (cents: number) => cents / 100;
