import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { AccessGuard } from '../../access/access.guard';
import { RequireAccess } from '../../access/access.decorator';
import { AccessLevel, Screen } from '../../access/access';
import { BudgetService } from './budget.service';
import { BudgetMonthQueryDto, CreateBudgetCategoryDto, CreateBudgetItemDto, UpdateBudgetCategoryDto, UpdateBudgetItemDto } from './dto/budget.dto';

@ApiTags('Financeiro - Planilha do mês')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, AccessGuard)
@Controller('financial/budget')
export class BudgetController {
  constructor(private readonly budgetService: BudgetService) {}

  @Get()
  @RequireAccess(Screen.FINANCIAL, AccessLevel.VIEW)
  @ApiOperation({
    summary: 'Planilha de gastos previstos do mês',
    description:
      'Acesso: Financeiro (Visualizar). `{ month, items, totals: { planned, paid, pending, count, paidCount }, byCategory }`. Na primeira abertura do mês, as contas fixas do último mês aberto são copiadas (mesmo valor, não pagas).',
  })
  findMonth(@Query() query: BudgetMonthQueryDto, @Req() req) {
    return this.budgetService.findMonth(query.month, req.user.organizationId, req.user.id);
  }

  @Post('items')
  @RequireAccess(Screen.FINANCIAL, AccessLevel.EDIT)
  @ApiOperation({ summary: 'Adicionar gasto previsto', description: 'Acesso: Financeiro (Editar)' })
  createItem(@Body() dto: CreateBudgetItemDto, @Req() req) {
    return this.budgetService.createItem(dto, req.user.organizationId, req.user.id);
  }

  @Patch('items/:id')
  @RequireAccess(Screen.FINANCIAL, AccessLevel.EDIT)
  @ApiOperation({ summary: 'Editar gasto previsto ou marcar como pago', description: 'Acesso: Financeiro (Editar). Marcar como pago só marca: não lança saída em Lançamentos.' })
  updateItem(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateBudgetItemDto, @Req() req) {
    return this.budgetService.updateItem(id, dto, req.user.organizationId, req.user.id);
  }

  @Delete('items/:id')
  @RequireAccess(Screen.FINANCIAL, AccessLevel.EDIT)
  @ApiOperation({ summary: 'Remover gasto previsto', description: 'Acesso: Financeiro (Editar). Conta fixa removida não volta nos meses seguintes ainda não abertos.' })
  removeItem(@Param('id', ParseUUIDPipe) id: string, @Req() req) {
    return this.budgetService.removeItem(id, req.user.organizationId, req.user.id);
  }

  @Get('categories')
  @RequireAccess(Screen.FINANCIAL, AccessLevel.VIEW)
  @ApiOperation({ summary: 'Categorias da planilha', description: 'Acesso: Financeiro (Visualizar). Ativas, A→Z.' })
  findCategories(@Req() req) {
    return this.budgetService.findCategories(req.user.organizationId);
  }

  @Post('categories')
  @RequireAccess(Screen.FINANCIAL, AccessLevel.EDIT)
  @ApiOperation({ summary: 'Criar categoria', description: 'Acesso: Financeiro (Editar). Nome repetido (sem diferenciar acento e maiúscula): 409.' })
  createCategory(@Body() dto: CreateBudgetCategoryDto, @Req() req) {
    return this.budgetService.createCategory(dto.name, req.user.organizationId, req.user.id);
  }

  @Patch('categories/:id')
  @RequireAccess(Screen.FINANCIAL, AccessLevel.EDIT)
  @ApiOperation({ summary: 'Renomear categoria', description: 'Acesso: Financeiro (Editar)' })
  renameCategory(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateBudgetCategoryDto, @Req() req) {
    return this.budgetService.renameCategory(id, dto.name, req.user.organizationId, req.user.id);
  }

  @Delete('categories/:id')
  @RequireAccess(Screen.FINANCIAL, AccessLevel.EDIT)
  @ApiOperation({ summary: 'Remover categoria', description: 'Acesso: Financeiro (Editar). Os itens que já usam continuam mostrando o nome.' })
  removeCategory(@Param('id', ParseUUIDPipe) id: string, @Req() req) {
    return this.budgetService.removeCategory(id, req.user.organizationId, req.user.id);
  }
}
