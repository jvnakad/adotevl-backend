import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsNumber, IsOptional, IsPositive, IsUUID, Matches, Max } from 'class-validator';
import { IsMarketingName } from '../../../marketing/dto/marketing-text';
import { IsIsoDate } from '../../../stock/stock-date';
import { BUDGET_AMOUNT_MAX, BUDGET_MONTH_MESSAGE, BUDGET_MONTH_PATTERN } from '../budget-month';

const AMOUNT_OPTIONS = { maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false };
const AMOUNT_MESSAGE = 'O valor deve ser um número com no máximo 2 casas decimais.';
const AMOUNT_MAX_MESSAGE = `O valor deve ser de no máximo ${BUDGET_AMOUNT_MAX.toLocaleString('pt-BR')}.`;
const POSITIVE_MESSAGE = 'O valor deve ser maior que zero.';
const DUE_DATE_MESSAGE = 'Informe uma data de vencimento válida.';

export class BudgetMonthQueryDto {
  @ApiProperty({ example: '2026-12', description: 'Mês da planilha (AAAA-MM)' })
  @Matches(BUDGET_MONTH_PATTERN, { message: BUDGET_MONTH_MESSAGE })
  month: string;
}

export class CreateBudgetItemDto {
  @ApiProperty({ example: '2026-12', description: 'Mês da planilha (AAAA-MM)' })
  @Matches(BUDGET_MONTH_PATTERN, { message: BUDGET_MONTH_MESSAGE })
  month: string;

  @ApiProperty({ example: 'Copel', description: 'Descrição (até 120 caracteres)' })
  @IsMarketingName(120, 'Informe a descrição.')
  description: string;

  @ApiPropertyOptional({ description: 'Categoria ativa da organização; sem ela, "Sem categoria"' })
  @IsOptional()
  @IsUUID('all', { message: 'Categoria inválida.' })
  categoryId?: string | null;

  @ApiProperty({ example: 299.44, description: 'Valor previsto (maior que zero, até 1 milhão, 2 casas)' })
  @IsNumber(AMOUNT_OPTIONS, { message: AMOUNT_MESSAGE })
  @IsPositive({ message: POSITIVE_MESSAGE })
  @Max(BUDGET_AMOUNT_MAX, { message: AMOUNT_MAX_MESSAGE })
  amount: number;

  @ApiPropertyOptional({ nullable: true, example: '2026-12-10', description: 'Vencimento (YYYY-MM-DD), opcional' })
  @IsOptional()
  @IsIsoDate({ message: DUE_DATE_MESSAGE })
  dueDate?: string | null;

  @ApiPropertyOptional({ description: 'Conta fixa: aparece sozinha no mês seguinte (padrão: não)' })
  @IsOptional()
  @IsBoolean({ message: 'Conta fixa deve ser verdadeiro ou falso.' })
  recurring?: boolean;
}

export class UpdateBudgetItemDto {
  @ApiPropertyOptional({ description: 'Descrição (até 120 caracteres)' })
  @IsOptional()
  @IsMarketingName(120, 'Informe a descrição.')
  description?: string;

  @ApiPropertyOptional({ description: 'Categoria ativa da organização; null tira a categoria' })
  @IsOptional()
  @IsUUID('all', { message: 'Categoria inválida.' })
  categoryId?: string | null;

  @ApiPropertyOptional({ description: 'Valor previsto (maior que zero, até 1 milhão, 2 casas)' })
  @IsOptional()
  @IsNumber(AMOUNT_OPTIONS, { message: AMOUNT_MESSAGE })
  @IsPositive({ message: POSITIVE_MESSAGE })
  @Max(BUDGET_AMOUNT_MAX, { message: AMOUNT_MAX_MESSAGE })
  amount?: number;

  @ApiPropertyOptional({ nullable: true, description: 'Vencimento (YYYY-MM-DD); null tira o vencimento' })
  @IsOptional()
  @IsIsoDate({ message: DUE_DATE_MESSAGE })
  dueDate?: string | null;

  @ApiPropertyOptional({ description: 'Conta fixa: aparece sozinha no mês seguinte' })
  @IsOptional()
  @IsBoolean({ message: 'Conta fixa deve ser verdadeiro ou falso.' })
  recurring?: boolean;

  @ApiPropertyOptional({ description: 'Pago (caixinha da planilha). Só marca: não lança saída em Lançamentos.' })
  @IsOptional()
  @IsBoolean({ message: 'Pago deve ser verdadeiro ou falso.' })
  isPaid?: boolean;
}

export class CreateBudgetCategoryDto {
  @ApiProperty({ example: 'Funcionamento do abrigo', description: 'Nome (até 60 caracteres; único entre as ativas da organização, sem diferenciar acento e maiúscula)' })
  @IsMarketingName(60, 'Informe o nome da categoria.')
  name: string;
}

export class UpdateBudgetCategoryDto {
  @ApiProperty({ description: 'Novo nome da categoria' })
  @IsMarketingName(60, 'Informe o nome da categoria.')
  name: string;
}
