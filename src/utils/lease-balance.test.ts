import { describe, expect, it } from 'vitest'
import { calculateLeaseCurrentBalance } from './lease-balance'

describe('lease current balance', () => {
  it('includes an opening balance while it is awaiting its first invoice', () => {
    expect(calculateLeaseCurrentBalance([], [{ amount: 8949344 }])).toBe(8949344)
  })

  it('does not count transferred or cancelled invoices alongside the carry-forward', () => {
    expect(calculateLeaseCurrentBalance([
      { status: 'transferred', balance: 0 },
      { status: 'cancelled', balance: 3612336 },
      { status: 'unpaid', balance: 120000 },
    ], [{ amount: 8949344 }])).toBe(9069344)
  })

  it('counts credits as negative and treats the invoiced balance as the source after billing', () => {
    expect(calculateLeaseCurrentBalance([
      { status: 'partially_paid', balance: 250000 },
      { status: 'paid', balance: 0 },
    ], [{ amount: -50000 }])).toBe(200000)
  })
})
