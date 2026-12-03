export type LeaseInvoiceBalanceEntry = {
  balance: number | null
  status: string
}

export type LeasePendingCharge = {
  amount: number | null
}

export function calculateLeaseCurrentBalance(
  invoices: LeaseInvoiceBalanceEntry[],
  pendingOneTimeCharges: LeasePendingCharge[],
) {
  const invoiceBalance = invoices
    .filter((invoice) => !['cancelled', 'transferred'].includes(invoice.status))
    .reduce((total, invoice) => total + (Number(invoice.balance) || 0), 0)
  const pendingChargeBalance = pendingOneTimeCharges
    .reduce((total, charge) => total + (Number(charge.amount) || 0), 0)

  return invoiceBalance + pendingChargeBalance
}
