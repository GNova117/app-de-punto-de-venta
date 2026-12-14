import { useState, type FormEvent } from 'react'
import { addExpense, deleteExpense } from '../repo'
import type { Expense, ExpensePaymentMethod } from '../types'
import { formatDateTime, formatMoney } from '../utils/format'

const SUGGESTIONS = ['Internet', 'Papel de baño', 'Limpieza', 'Comida', 'Luz', 'Agua']

const METHOD_LABELS: Record<ExpensePaymentMethod, string> = {
  efectivo: '💵 Efectivo de la caja',
  transferencia: '🏦 Transferencia',
}

interface Props {
  /** Día del corte, YYYY-MM-DD. */
  day: string
  expenses: Expense[]
  total: number
  /** Con el corte cerrado los gastos ya no se pueden agregar ni borrar. */
  closed: boolean
}

export default function DayExpenses({ day, expenses, total, closed }: Props) {
  const [formOpen, setFormOpen] = useState(false)
  const [error, setError] = useState('')

  async function handleDelete(expense: Expense) {
    if (!confirm(`¿Borrar el gasto "${expense.description}" de ${formatMoney(expense.amount)}?`)) {
      return
    }
    setError('')
    const result = await deleteExpense(expense.id!)
    if (!result.ok) setError(result.error)
  }

  return (
    <section className="mb-6">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-stone-700">
          Gastos del día
          {expenses.length > 0 && (
            <span className="ml-2 font-normal text-stone-500">-{formatMoney(total)}</span>
          )}
        </h2>
        {!closed && !formOpen && (
          <button
            onClick={() => setFormOpen(true)}
            className="rounded-lg border border-brand-600 bg-white px-3 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50 print:hidden"
          >
            + Agregar gasto
          </button>
        )}
      </div>

      {formOpen && !closed && <ExpenseForm day={day} onDone={() => setFormOpen(false)} />}
      {error && <p className="mb-3 text-sm text-red-600 print:hidden">{error}</p>}

      {expenses.length > 0 ? (
        <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-stone-50 text-xs text-stone-500">
              <tr>
                <th className="px-4 py-2">Registrado</th>
                <th className="px-4 py-2">Concepto</th>
                <th className="px-4 py-2">Pagado con</th>
                <th className="px-4 py-2 text-right">Monto</th>
                {!closed && <th className="w-10 print:hidden" />}
              </tr>
            </thead>
            <tbody>
              {expenses.map((e) => (
                <tr key={e.id} className="border-t border-stone-100">
                  <td className="px-4 py-2 text-stone-500">{formatDateTime(e.createdAt)}</td>
                  <td className="px-4 py-2 font-medium text-stone-800">{e.description}</td>
                  <td className="px-4 py-2 capitalize text-stone-600">{e.paymentMethod}</td>
                  <td className="px-4 py-2 text-right font-medium text-orange-700">
                    -{formatMoney(e.amount)}
                  </td>
                  {!closed && (
                    <td className="px-2 py-2 text-right print:hidden">
                      <button
                        onClick={() => handleDelete(e)}
                        aria-label={`Borrar gasto ${e.description}`}
                        title="Borrar gasto"
                        className="rounded p-1 text-stone-400 hover:bg-red-50 hover:text-red-600"
                      >
                        🗑️
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        !formOpen && (
          <p className="rounded-xl border border-dashed border-stone-300 bg-white/60 p-4 text-center text-sm text-stone-500">
            {closed
              ? 'No se registraron gastos este día.'
              : 'Si pagaste algo con dinero del local (internet, papel de baño, comida...), agrégalo aquí y se resta solo del corte.'}
          </p>
        )
      )}
    </section>
  )
}

function ExpenseForm({ day, onDone }: { day: string; onDone: () => void }) {
  const [description, setDescription] = useState('')
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<ExpensePaymentMethod>('efectivo')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    setSaving(true)
    const result = await addExpense({
      day,
      description,
      amount: Number(amount),
      paymentMethod: method,
    })
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    onDone()
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="mb-3 rounded-xl border border-stone-200 bg-white p-4 print:hidden"
    >
      <label className="mb-1 block text-xs font-medium text-stone-600" htmlFor="expense-description">
        ¿En qué se gastó?
      </label>
      <input
        id="expense-description"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder="Ej. Internet, papel de baño, unas papitas"
        autoFocus
        className="mb-2 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
      />
      <div className="mb-3 flex flex-wrap gap-1.5">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setDescription(s)}
            className={`rounded-full px-2.5 py-1 text-xs ${
              description === s
                ? 'bg-brand-600 text-white'
                : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
            }`}
          >
            {s}
          </button>
        ))}
      </div>

      <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-medium text-stone-600" htmlFor="expense-amount">
            Monto
          </label>
          <input
            id="expense-amount"
            type="number"
            inputMode="decimal"
            min={0}
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0.00"
            className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <p className="mb-1 text-xs font-medium text-stone-600">Se pagó con</p>
          <div className="grid grid-cols-2 gap-1.5">
            {(Object.keys(METHOD_LABELS) as ExpensePaymentMethod[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMethod(m)}
                aria-pressed={method === m}
                className={`rounded-lg border px-2 py-2 text-xs font-medium ${
                  method === m
                    ? 'border-brand-600 bg-brand-600 text-white'
                    : 'border-stone-300 bg-white text-stone-600 hover:bg-stone-50'
                }`}
              >
                {METHOD_LABELS[m]}
              </button>
            ))}
          </div>
        </div>
      </div>

      <p className="mb-3 text-xs text-stone-500">
        Se resta {method === 'efectivo' ? 'del efectivo' : 'de las transferencias'} y del total del
        corte.
      </p>
      {error && <p className="mb-3 text-sm text-red-600">{error}</p>}

      <div className="flex gap-2">
        <button
          type="button"
          onClick={onDone}
          disabled={saving}
          className="flex-1 rounded-lg border border-stone-300 py-2 text-sm text-stone-600 hover:bg-stone-50"
        >
          Cancelar
        </button>
        <button
          type="submit"
          disabled={saving || !description.trim() || !amount}
          className="flex-1 rounded-lg bg-brand-600 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-40"
        >
          {saving ? 'Guardando...' : 'Guardar gasto'}
        </button>
      </div>
    </form>
  )
}
