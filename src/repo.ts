import { summarizeExpenses, summarizeSales } from './cutoffSummary'
import { db, todayRange } from './db'
import { todayInputValue } from './utils/format'
import type {
  AppliedPromotion,
  CashCutoff,
  Category,
  Expense,
  ExpensePaymentMethod,
  MovementType,
  PaymentMethod,
  Product,
  Promotion,
  PromotionKind,
  Sale,
  SaleItem,
  StockMovement,
} from './types'

// ---------- Categorías ----------

export async function listCategories(): Promise<Category[]> {
  return db.categories.orderBy('name').toArray()
}

export async function findCategoryByName(name: string): Promise<Category | undefined> {
  return db.categories.where('name').equalsIgnoreCase(name.trim()).first()
}

type SaveCategoryResult = { ok: true; id: number } | { ok: false; error: string }

export async function saveCategory(input: {
  id?: number
  name: string
  color: string
}): Promise<SaveCategoryResult> {
  const name = input.name.trim()
  if (!name) return { ok: false, error: 'El nombre de la categoría es obligatorio' }

  const existing = await findCategoryByName(name)
  if (existing && existing.id !== input.id) {
    return { ok: false, error: `Ya existe la categoría "${existing.name}".` }
  }

  if (input.id) {
    await db.categories.update(input.id, { name, color: input.color })
    return { ok: true, id: input.id }
  }
  const id = await db.categories.add({ name, color: input.color, createdAt: new Date().toISOString() })
  return { ok: true, id: id as number }
}

export async function deleteCategory(id: number): Promise<{ ok: boolean; reason?: string }> {
  const inUse = await db.products.where('categoryId').equals(id).count()
  if (inUse > 0) {
    return { ok: false, reason: `Hay ${inUse} producto(s) usando esta categoría.` }
  }
  await db.categories.delete(id)
  return { ok: true }
}

// ---------- Productos ----------

export async function listProducts(): Promise<Product[]> {
  return db.products.orderBy('name').toArray()
}

export async function getProductByBarcode(barcode: string): Promise<Product | undefined> {
  return db.products.where('barcode').equals(barcode).first()
}

export async function createProduct(
  data: Omit<Product, 'id' | 'createdAt' | 'updatedAt'>,
): Promise<number> {
  const now = new Date().toISOString()
  const id = await db.products.add({
    ...data,
    createdAt: now,
    updatedAt: now,
  })
  if (data.stock > 0) {
    await db.stockMovements.add({
      productId: id as number,
      type: 'entrada',
      quantity: data.stock,
      reason: 'Alta inicial',
      date: now,
    })
  }
  return id as number
}

export async function updateProduct(id: number, changes: Partial<Product>): Promise<void> {
  await db.products.update(id, { ...changes, updatedAt: new Date().toISOString() })
}

export async function deleteProduct(id: number): Promise<void> {
  await db.products.delete(id)
  await db.stockMovements.where('productId').equals(id).delete()
}

// ---------- Movimientos de stock (entradas / salidas) ----------

export async function registerStockMovement(input: {
  productId: number
  type: MovementType
  quantity: number
  reason: string
  note?: string
}): Promise<{ ok: boolean; error?: string }> {
  const product = await db.products.get(input.productId)
  if (!product) return { ok: false, error: 'Producto no encontrado' }

  if (input.type === 'salida' && product.stock < input.quantity) {
    return { ok: false, error: 'No hay suficiente stock disponible' }
  }

  const newStock =
    input.type === 'entrada' ? product.stock + input.quantity : product.stock - input.quantity

  await db.transaction('rw', db.products, db.stockMovements, async () => {
    await db.products.update(input.productId, {
      stock: newStock,
      updatedAt: new Date().toISOString(),
    })
    await db.stockMovements.add({
      productId: input.productId,
      type: input.type,
      quantity: input.quantity,
      reason: input.reason,
      note: input.note,
      date: new Date().toISOString(),
    })
  })

  return { ok: true }
}

export async function listStockMovements(): Promise<Array<StockMovement & { product?: Product }>> {
  const movements = await db.stockMovements.orderBy('date').reverse().toArray()
  const products = await db.products.toArray()
  const byId = new Map(products.map((p) => [p.id, p]))
  return movements.map((m) => ({ ...m, product: byId.get(m.productId) }))
}

// ---------- Ventas ----------

export async function createSale(input: {
  items: SaleItem[]
  paymentMethod: PaymentMethod
  cashAmount: number
  transferAmount: number
  discount?: number
  appliedPromotions?: AppliedPromotion[]
  cashReceived?: number
}): Promise<{ ok: boolean; error?: string; saleId?: number }> {
  if (input.items.length === 0) {
    return { ok: false, error: 'El carrito está vacío' }
  }

  const subtotal = input.items.reduce((sum, it) => sum + it.price * it.quantity, 0)
  const discount = input.discount ?? 0
  const total = Math.max(0, subtotal - discount)

  // Validar stock disponible
  for (const item of input.items) {
    const product = await db.products.get(item.productId)
    if (!product || product.stock < item.quantity) {
      return { ok: false, error: `Stock insuficiente para "${item.name}"` }
    }
  }

  let saleId = 0
  await db.transaction('rw', db.products, db.stockMovements, db.sales, async () => {
    const now = new Date().toISOString()
    saleId = (await db.sales.add({
      date: now,
      items: input.items,
      total,
      discount,
      appliedPromotions: input.appliedPromotions ?? [],
      paymentMethod: input.paymentMethod,
      cashAmount: input.cashAmount,
      transferAmount: input.transferAmount,
      cashReceived: input.cashReceived,
    })) as number

    for (const item of input.items) {
      const product = await db.products.get(item.productId)
      if (!product) continue
      await db.products.update(item.productId, {
        stock: product.stock - item.quantity,
        updatedAt: now,
      })
      await db.stockMovements.add({
        productId: item.productId,
        type: 'salida',
        quantity: item.quantity,
        reason: 'Venta',
        note: `Venta #${saleId}`,
        date: now,
      })
    }
  })

  return { ok: true, saleId }
}

export async function listSalesByDate(dateStr?: string): Promise<Sale[]> {
  const { start, end } = todayRange(dateStr)
  return db.sales
    .where('date')
    .between(start, end, true, true)
    .reverse()
    .sortBy('date')
}

export async function getDailyCutoff(dateStr?: string) {
  const day = dateStr ?? todayInputValue()
  const { start, end } = todayRange(day)
  const [sales, refunds, expenses, closedCutoff, liveCashFloat] = await Promise.all([
    listSalesByDate(day),
    db.sales.where('cancelledAt').between(start, end, true, true).sortBy('cancelledAt'),
    listExpensesByDay(day),
    getCashCutoffByDate(day),
    getCashFloat(),
  ])
  const salesSummary = summarizeSales(sales, refunds)
  const expensesSummary = summarizeExpenses(expenses)
  return {
    date: day,
    sales,
    refunds,
    expenses,
    ...salesSummary,
    ...expensesSummary,
    // Lo que queda de las ventas después de pagar los gastos del día con dinero del negocio.
    netCash: salesSummary.totalCash - expensesSummary.expensesCash,
    netTransfer: salesSummary.totalTransfer - expensesSummary.expensesTransfer,
    netTotal: salesSummary.total - expensesSummary.expensesTotal,
    netProfit: salesSummary.totalProfit - expensesSummary.expensesTotal,
    // Un día ya cerrado conserva el fondo que tenía al cerrarse, aunque luego lo cambies.
    cashFloat: closedCutoff ? (closedCutoff.cashFloat ?? 0) : liveCashFloat,
  }
}

export async function cancelSale(
  saleId: number,
  reason: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  // La devolución cuenta en el corte de hoy; si ya se cerró, el cierre guardado dejaría de cuadrar.
  if (await getCashCutoffByDate(todayInputValue())) {
    return {
      ok: false,
      error: 'El corte de hoy ya está cerrado. Las cancelaciones se podrán hacer a partir de mañana.',
    }
  }

  try {
    await db.transaction('rw', db.sales, db.products, db.stockMovements, async () => {
      const sale = await db.sales.get(saleId)
      if (!sale) throw new Error('La venta no existe.')
      if (sale.cancelledAt) throw new Error('Esta venta ya estaba cancelada.')

      const now = new Date().toISOString()
      await db.sales.update(saleId, { cancelledAt: now, cancelReason: reason.trim() || undefined })
      for (const item of sale.items) {
        const product = await db.products.get(item.productId)
        if (!product) continue
        await db.products.update(item.productId, {
          stock: product.stock + item.quantity,
          updatedAt: now,
        })
        await db.stockMovements.add({
          productId: item.productId,
          type: 'entrada',
          quantity: item.quantity,
          reason: 'Cancelación de venta',
          note: `Venta #${saleId}`,
          date: now,
        })
      }
    })
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'No se pudo cancelar la venta.' }
  }
  return { ok: true }
}

// ---------- Corte de caja (cierre persistido) ----------

export async function getCashCutoffByDate(dateStr: string): Promise<CashCutoff | undefined> {
  return db.cashCutoffs.where('date').equals(dateStr).first()
}

export async function listCashCutoffs(): Promise<CashCutoff[]> {
  return db.cashCutoffs.orderBy('date').reverse().toArray()
}

export async function closeCashCutoff(
  dateStr: string,
): Promise<{ ok: true; cutoff: CashCutoff } | { ok: false; error: string }> {
  const existing = await getCashCutoffByDate(dateStr)
  if (existing) {
    return { ok: false, error: 'Este día ya tiene un corte cerrado.' }
  }

  const summary = await getDailyCutoff(dateStr)
  if (summary.count === 0 && summary.expensesCount === 0) {
    return { ok: false, error: 'No hay ventas ni gastos registrados en esta fecha para cerrar el corte.' }
  }

  const record: Omit<CashCutoff, 'id'> = {
    date: dateStr,
    closedAt: new Date().toISOString(),
    totalCash: summary.totalCash,
    totalTransfer: summary.totalTransfer,
    total: summary.total,
    totalCost: summary.totalCost,
    totalProfit: summary.totalProfit,
    salesCount: summary.count,
    cashFloat: summary.cashFloat,
    expensesCash: summary.expensesCash,
    expensesTransfer: summary.expensesTransfer,
    expensesTotal: summary.expensesTotal,
  }

  let id = 0
  try {
    id = (await db.cashCutoffs.add(record)) as number
  } catch {
    return { ok: false, error: 'Este día ya tiene un corte cerrado.' }
  }
  return { ok: true, cutoff: { ...record, id } }
}

// ---------- Fondo de caja ----------

const CASH_FLOAT_KEY = 'cashFloat'

/** Fondo de caja vigente (se mantiene igual día con día hasta que se cambie). */
export async function getCashFloat(): Promise<number> {
  const row = await db.settings.get(CASH_FLOAT_KEY)
  return row ? Number(row.value) || 0 : 0
}

export async function setCashFloat(amount: number): Promise<void> {
  await db.settings.put({ key: CASH_FLOAT_KEY, value: String(Math.max(0, amount)) })
}

// ---------- Gastos ----------

export async function listExpensesByDay(day: string): Promise<Expense[]> {
  return db.expenses.where('day').equals(day).sortBy('createdAt')
}

const CUTOFF_CLOSED_FOR_EXPENSES =
  'El corte de este día ya está cerrado; ya no se pueden agregar ni borrar sus gastos.'

export async function addExpense(input: {
  day: string
  description: string
  amount: number
  paymentMethod: ExpensePaymentMethod
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const description = input.description.trim()
  if (!description) return { ok: false, error: 'Escribe en qué se gastó.' }
  const amount = Math.round(input.amount * 100) / 100
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: 'El monto debe ser mayor a $0.' }
  }

  try {
    // Un corte cerrado no debe cambiar: se revisa y se guarda en la misma transacción.
    await db.transaction('rw', db.cashCutoffs, db.expenses, async () => {
      if (await getCashCutoffByDate(input.day)) throw new Error(CUTOFF_CLOSED_FOR_EXPENSES)
      await db.expenses.add({
        day: input.day,
        description,
        amount,
        paymentMethod: input.paymentMethod,
        createdAt: new Date().toISOString(),
      })
    })
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'No se pudo guardar el gasto.' }
  }
  return { ok: true }
}

export async function deleteExpense(id: number): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await db.transaction('rw', db.cashCutoffs, db.expenses, async () => {
      const expense = await db.expenses.get(id)
      if (!expense) return
      if (await getCashCutoffByDate(expense.day)) throw new Error(CUTOFF_CLOSED_FOR_EXPENSES)
      await db.expenses.delete(id)
    })
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'No se pudo borrar el gasto.' }
  }
  return { ok: true }
}

// ---------- Promociones ----------

export async function listPromotions(): Promise<Promotion[]> {
  return db.promotions.orderBy('id').toArray()
}

export async function savePromotion(input: {
  id?: number
  name: string
  productIds: number[]
  kind: PromotionKind
  bundleQuantity?: number
  bundlePrice?: number
  secondUnitDiscountPercent?: number
  active: boolean
}): Promise<{ ok: true; id: number } | { ok: false; error: string }> {
  const name = input.name.trim()
  if (!name) return { ok: false, error: 'El nombre de la promoción es obligatorio' }
  if (input.productIds.length === 0) {
    return { ok: false, error: 'Selecciona al menos un producto para la promoción' }
  }

  if (input.kind === 'secondUnitDiscount') {
    if (
      !Number.isFinite(input.secondUnitDiscountPercent) ||
      input.secondUnitDiscountPercent! <= 0 ||
      input.secondUnitDiscountPercent! > 100
    ) {
      return { ok: false, error: 'El descuento de la segunda unidad debe ser mayor a 0% y máximo 100%' }
    }
  } else {
    if (!Number.isInteger(input.bundleQuantity) || input.bundleQuantity! < 2) {
      return { ok: false, error: 'La cantidad de la promoción debe ser un entero de al menos 2' }
    }
    if (!(input.bundlePrice! >= 0)) {
      return { ok: false, error: 'El precio de la promoción no es válido' }
    }
  }

  const fields =
    input.kind === 'secondUnitDiscount'
      ? {
          kind: 'secondUnitDiscount' as const,
          bundleQuantity: undefined,
          bundlePrice: undefined,
          secondUnitDiscountPercent: input.secondUnitDiscountPercent,
        }
      : {
          kind: 'bundle' as const,
          bundleQuantity: input.bundleQuantity,
          bundlePrice: input.bundlePrice,
          secondUnitDiscountPercent: undefined,
        }

  const now = new Date().toISOString()
  if (input.id) {
    await db.promotions.update(input.id, {
      name,
      productIds: input.productIds,
      ...fields,
      active: input.active,
      updatedAt: now,
    })
    return { ok: true, id: input.id }
  }

  const id = await db.promotions.add({
    name,
    productIds: input.productIds,
    ...fields,
    active: input.active,
    createdAt: now,
    updatedAt: now,
  })
  return { ok: true, id: id as number }
}

export async function deletePromotion(id: number): Promise<void> {
  await db.promotions.delete(id)
}

// ---------- Ganancias ----------

export interface ProductProfitSummary {
  productId: number
  name: string
  barcode: string
  cost: number
  price: number
  unitProfit: number
  marginPct: number
  stock: number
  stockProfitPotential: number
}

export async function getCatalogProfitSummary(): Promise<ProductProfitSummary[]> {
  const products = await db.products.toArray()
  return products
    .map((p) => {
      const unitProfit = p.price - p.cost
      const marginPct = p.price > 0 ? (unitProfit / p.price) * 100 : 0
      return {
        productId: p.id!,
        name: p.name,
        barcode: p.barcode,
        cost: p.cost,
        price: p.price,
        unitProfit,
        marginPct,
        stock: p.stock,
        stockProfitPotential: unitProfit * p.stock,
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}

export interface SalesProfitRow {
  productId: number
  name: string
  quantitySold: number
  revenue: number
  cost: number
  profit: number
}

export interface SalesProfitReport {
  from: string
  to: string
  rows: SalesProfitRow[]
  totalRevenue: number
  totalCost: number
  totalDiscount: number
  totalProfit: number
  salesCount: number
}

export async function getSalesProfitReport(
  fromDateStr: string,
  toDateStr: string,
): Promise<SalesProfitReport> {
  const { start } = todayRange(fromDateStr)
  const { end } = todayRange(toDateStr)
  const sales = (await db.sales.where('date').between(start, end, true, true).toArray()).filter(
    (s) => !s.cancelledAt,
  )

  const rowsMap = new Map<number, SalesProfitRow>()
  let totalDiscount = 0

  for (const sale of sales) {
    totalDiscount += sale.discount ?? 0
    for (const item of sale.items) {
      const row = rowsMap.get(item.productId) ?? {
        productId: item.productId,
        name: item.name,
        quantitySold: 0,
        revenue: 0,
        cost: 0,
        profit: 0,
      }
      const revenue = item.price * item.quantity
      const cost = (item.cost ?? 0) * item.quantity
      row.quantitySold += item.quantity
      row.revenue += revenue
      row.cost += cost
      row.profit += revenue - cost
      rowsMap.set(item.productId, row)
    }
  }

  const rows = Array.from(rowsMap.values()).sort((a, b) => b.profit - a.profit)
  const totalRevenue = sales.reduce((sum, s) => sum + s.total, 0)
  const totalCost = rows.reduce((sum, r) => sum + r.cost, 0)
  const totalProfit = totalRevenue - totalCost

  return {
    from: fromDateStr,
    to: toDateStr,
    rows,
    totalRevenue,
    totalCost,
    totalDiscount,
    totalProfit,
    salesCount: sales.length,
  }
}
