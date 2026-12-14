import { useState } from 'react'
import { useAdmin } from '../admin-session'
import { hasAdminPin, verifyAdminPin } from '../auth'
import { deleteExpense } from '../repo'
import type { Expense } from '../types'
import { formatDateTime, formatMoney } from '../utils/format'

interface Props {
  expense: Expense
  onClose: () => void
}

export default function DeleteExpenseDialog({ expense, onClose }: Props) {
  const { unlocked } = useAdmin()
  const [needsPin] = useState(() => hasAdminPin() && !unlocked)
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function confirmDelete() {
    setError('')
    setBusy(true)
    if (needsPin && !(await verifyAdminPin(pin))) {
      setBusy(false)
      setError('Contraseña de administrador incorrecta.')
      setPin('')
      return
    }
    const result = await deleteExpense(expense.id!)
    setBusy(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 print:hidden">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          confirmDelete()
        }}
        className="max-h-[90vh] w-full max-w-sm overflow-y-auto rounded-xl bg-white p-5 shadow-xl"
      >
        <h3 className="text-lg font-semibold text-stone-800">Borrar gasto</h3>
        <p className="mb-4 text-sm text-stone-500">
          Registrado el {formatDateTime(expense.createdAt)}
        </p>

        <div className="mb-4 rounded-lg bg-orange-50 p-3 text-sm text-orange-900">
          <p className="font-medium">
            {expense.description} · {formatMoney(expense.amount)}
          </p>
          <p className="mt-1 text-xs text-orange-800">
            Se pagó con {expense.paymentMethod}. Al borrarlo, ese monto deja de restarse del corte.
          </p>
        </div>

        {needsPin ? (
          <>
            <label
              className="mb-1 block text-xs font-medium text-stone-600"
              htmlFor="delete-expense-pin"
            >
              Contraseña de administrador
            </label>
            <input
              id="delete-expense-pin"
              type="password"
              autoComplete="current-password"
              autoFocus
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              className="mb-3 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
            />
          </>
        ) : (
          !hasAdminPin() && (
            <p className="mb-3 text-xs text-stone-500">
              Crea una contraseña en Administración para que solo ustedes puedan borrar gastos.
            </p>
          )
        )}

        {error && <p className="mb-3 text-sm text-red-600">{error}</p>}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="flex-1 rounded-lg border border-stone-300 py-2 text-sm text-stone-600 hover:bg-stone-50"
          >
            Volver
          </button>
          <button
            type="submit"
            disabled={busy || (needsPin && !pin)}
            className="flex-1 rounded-lg bg-red-600 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
          >
            {busy ? 'Borrando...' : 'Borrar gasto'}
          </button>
        </div>
      </form>
    </div>
  )
}
