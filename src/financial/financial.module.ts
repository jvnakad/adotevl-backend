import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FinancialEntry } from './financial-entry.entity';
import { FinancialExpense } from './financial-expense.entity';
import { FinancialService } from './financial.service';
import { FinancialController } from './financial.controller';
import { FinancialBudgetCategory } from './budget/budget-category.entity';
import { FinancialBudgetItem } from './budget/budget-item.entity';
import { FinancialBudgetMonth } from './budget/budget-month.entity';
import { BudgetService } from './budget/budget.service';
import { BudgetController } from './budget/budget.controller';

@Module({
  imports: [TypeOrmModule.forFeature([FinancialEntry, FinancialExpense, FinancialBudgetCategory, FinancialBudgetItem, FinancialBudgetMonth])],
  controllers: [FinancialController, BudgetController],
  providers: [FinancialService, BudgetService],
})
export class FinancialModule {}
