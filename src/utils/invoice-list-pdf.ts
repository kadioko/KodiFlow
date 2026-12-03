import { formatCurrency, formatDate } from './currency'

export type InvoiceListPdfItem = {
  tenant_id: string
  invoice_number: string
  tenant_name: string
  tenant_phone: string | null
  unit_name: string
  property_name: string
  billing_period_start: string
  billing_period_end: string
  subtotal: number
  rent_amount: number
  service_charge_amount: number
  other_charges_amount: number
  amount_paid: number
  balance: number
  due_date: string
  status: string
}

export type InvoiceListTotals = {
  accounts: number
  invoices: number
  expected: number
  rent: number
  serviceCharge: number
  otherCharges: number
  collected: number
  outstanding: number
  credits: number
}

export function calculateInvoiceListTotals(invoices: InvoiceListPdfItem[]): InvoiceListTotals {
  const totals = invoices.reduce<Omit<InvoiceListTotals, 'accounts' | 'invoices'>>((sum, invoice) => ({
    expected: sum.expected + invoice.subtotal,
    rent: sum.rent + invoice.rent_amount,
    serviceCharge: sum.serviceCharge + invoice.service_charge_amount,
    otherCharges: sum.otherCharges + invoice.other_charges_amount,
    collected: sum.collected + invoice.amount_paid,
    outstanding: sum.outstanding + Math.max(invoice.balance, 0),
    credits: sum.credits + Math.max(-invoice.balance, 0),
  }), { expected: 0, rent: 0, serviceCharge: 0, otherCharges: 0, collected: 0, outstanding: 0, credits: 0 })
  return {
    ...totals,
    accounts: new Set(invoices.map((invoice) => invoice.tenant_id)).size,
    invoices: invoices.length,
  }
}

export async function createInvoiceListPdf(invoices: InvoiceListPdfItem[], statusLabel: string) {
  const { default: jsPDF } = await import('jspdf')
  const pdf = new jsPDF('p', 'mm', 'a4')
  const pageWidth = pdf.internal.pageSize.getWidth()
  const pageHeight = pdf.internal.pageSize.getHeight()
  const margin = 14
  const contentWidth = pageWidth - margin * 2
  const isLandlordReport = statusLabel === 'Outstanding'
  const title = isLandlordReport ? 'Outstanding Accounts Report' : `${statusLabel} invoices`
  const totals = calculateInvoiceListTotals(invoices)
  const groups = new Map<string, InvoiceListPdfItem[]>()
  for (const invoice of invoices) {
    const group = groups.get(invoice.tenant_id) || []
    group.push(invoice)
    groups.set(invoice.tenant_id, group)
  }
  let y = 0

  const drawContinuationHeader = () => {
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(9)
    pdf.setTextColor(51, 65, 85)
    pdf.text(`${title} - Continued`, margin, 13)
    pdf.setDrawColor(226, 232, 240)
    pdf.line(margin, 17, pageWidth - margin, 17)
    y = 23
  }

  pdf.setFillColor(15, 23, 42)
  pdf.rect(0, 0, pageWidth, isLandlordReport ? 43 : 37, 'F')
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(17)
  pdf.setTextColor(255, 255, 255)
  pdf.text(title, margin, 17)
  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(9)
  pdf.setTextColor(203, 213, 225)
  pdf.text(`${totals.accounts} accounts  |  ${invoices.length} invoices  |  Generated ${formatDate(new Date())}`, margin, 26)
  if (isLandlordReport) {
    pdf.setFontSize(8)
    pdf.text('Includes unpaid, partially paid and overdue invoices with a remaining balance.', margin, 33)
  }
  y = isLandlordReport ? 51 : 46

  const ensureSpace = (needed: number) => {
    if (y + needed <= pageHeight - margin - 10) return
    pdf.addPage()
    drawContinuationHeader()
  }

  const wrap = (value: string, width: number, size: number) => {
    pdf.setFontSize(size)
    return pdf.splitTextToSize(value, width) as string[]
  }

  for (const accountInvoices of groups.values()) {
    const account = accountInvoices[0]
    const accountOutstanding = accountInvoices.reduce((sum, invoice) => sum + Math.max(invoice.balance, 0), 0)
    const accountHeader = wrap(account.tenant_name || 'Unknown tenant', contentWidth - 42, 9)
    const accountHeaderHeight = 10 + accountHeader.length * 4.5 + (account.tenant_phone ? 4.5 : 0)
    const firstInvoice = accountInvoices[0]
    const firstLocationLines = wrap(`Property: ${firstInvoice.property_name || 'Unknown property'} | Unit: ${firstInvoice.unit_name || 'Unknown unit'}`, contentWidth - 2, 8)
    const firstPeriodLines = wrap(`Period: ${formatDate(firstInvoice.billing_period_start)} - ${formatDate(firstInvoice.billing_period_end)} | Due: ${formatDate(firstInvoice.due_date)}`, contentWidth - 2, 8)
    ensureSpace(accountHeaderHeight + 8 + 34 + (firstLocationLines.length + firstPeriodLines.length) * 4.5)
    pdf.setFillColor(241, 245, 249)
    pdf.rect(margin, y, contentWidth, accountHeaderHeight, 'F')
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(9)
    pdf.setTextColor(15, 23, 42)
    pdf.text(accountHeader, margin + 2, y + 5)
    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(7)
    pdf.setTextColor(71, 85, 105)
    pdf.text(`${accountInvoices.length} invoice${accountInvoices.length === 1 ? '' : 's'}`, margin + 2, y + 5 + accountHeader.length * 4.5)
    if (account.tenant_phone) pdf.text(account.tenant_phone, margin + 2, y + 9 + accountHeader.length * 4.5)
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(8)
    pdf.setTextColor(185, 28, 28)
    pdf.text(`Due: ${formatCurrency(accountOutstanding)}`, pageWidth - margin - 2, y + 5, { align: 'right' })
    y += accountHeaderHeight + 2

    for (const invoice of accountInvoices) {
      const locationLines = wrap(`Property: ${invoice.property_name || 'Unknown property'} | Unit: ${invoice.unit_name || 'Unknown unit'}`, contentWidth - 2, 8)
      const periodLines = wrap(`Period: ${formatDate(invoice.billing_period_start)} - ${formatDate(invoice.billing_period_end)} | Due: ${formatDate(invoice.due_date)}`, contentWidth - 2, 8)
      const rowHeight = 34 + (locationLines.length + periodLines.length) * 4.5
      ensureSpace(rowHeight)

      pdf.setDrawColor(226, 232, 240)
      pdf.line(margin, y, pageWidth - margin, y)
      y += 5

      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(9)
      pdf.setTextColor(15, 23, 42)
      pdf.text(`Invoice: ${invoice.invoice_number || 'Number unavailable'}`, margin, y)
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(8)
      pdf.setTextColor(invoice.status === 'overdue' ? 185 : 161, invoice.status === 'overdue' ? 28 : 98, invoice.status === 'overdue' ? 28 : 7)
      pdf.text(invoice.status.replaceAll('_', ' ').toUpperCase(), pageWidth - margin, y, { align: 'right' })
      y += 6

      pdf.setFont('helvetica', 'normal')
      pdf.setFontSize(7)
      pdf.setTextColor(71, 85, 105)
      pdf.text(`Account: ${account.tenant_name || 'Unknown tenant'}`, margin, y)
      y += 4.5

      pdf.setFont('helvetica', 'normal')
      pdf.setFontSize(8)
      pdf.setTextColor(71, 85, 105)
      pdf.text(locationLines, margin, y)
      y += locationLines.length * 4.5
      pdf.text(periodLines, margin, y)
      y += periodLines.length * 4.5 + 2

      const chargeBreakdown = [
        `Rent: ${formatCurrency(invoice.rent_amount)}`,
        `Service charge: ${formatCurrency(invoice.service_charge_amount)}`,
        ...(invoice.other_charges_amount !== 0 ? [`Other charges: ${formatCurrency(invoice.other_charges_amount)}`] : []),
      ].join('  |  ')
      const chargeLines = wrap(chargeBreakdown, contentWidth - 2, 8)
      pdf.setFont('helvetica', 'normal')
      pdf.setFontSize(8)
      pdf.setTextColor(51, 65, 85)
      pdf.text(chargeLines, margin, y)
      y += chargeLines.length * 4.5 + 2

      const metrics = [
        { label: 'Expected', amount: invoice.subtotal, color: [51, 65, 85] as [number, number, number] },
        { label: 'Collected', amount: invoice.amount_paid, color: [22, 101, 52] as [number, number, number] },
        {
          label: 'Outstanding',
          amount: Math.max(invoice.balance, 0),
          color: [185, 28, 28] as [number, number, number],
        },
      ]
      const columnWidth = contentWidth / metrics.length
      metrics.forEach((metric, index) => {
        const x = margin + index * columnWidth
        pdf.setFont('helvetica', 'normal')
        pdf.setFontSize(7)
        pdf.setTextColor(100, 116, 139)
        pdf.text(metric.label, x, y)
        pdf.setFont('helvetica', 'bold')
        pdf.setFontSize(9)
        pdf.setTextColor(...metric.color)
        pdf.text(formatCurrency(metric.amount), x, y + 5)
      })
      y += 12
    }
    y += 2
  }

  ensureSpace(totals.credits > 0 ? 53 : 45)
  const summaryHeight = totals.credits > 0 ? 49 : 41
  pdf.setFillColor(241, 245, 249)
  pdf.roundedRect(margin, y, contentWidth, summaryHeight, 2, 2, 'F')
  y += 8
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(10)
  pdf.setTextColor(15, 23, 42)
  pdf.text(`TOTALS - ${totals.accounts} accounts / ${invoices.length} invoices`, margin + 4, y)
  y += 7

  const summaryMetrics = [
    { label: 'Expected', amount: totals.expected, color: [51, 65, 85] as [number, number, number] },
    { label: 'Collected', amount: totals.collected, color: [22, 101, 52] as [number, number, number] },
    { label: 'Outstanding', amount: totals.outstanding, color: [185, 28, 28] as [number, number, number] },
  ]
  const summaryColumnWidth = (contentWidth - 8) / summaryMetrics.length
  summaryMetrics.forEach((metric, index) => {
    const x = margin + 4 + index * summaryColumnWidth
    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(7)
    pdf.setTextColor(71, 85, 105)
    pdf.text(metric.label, x, y)
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(9)
    pdf.setTextColor(...metric.color)
    pdf.text(formatCurrency(metric.amount), x, y + 5)
  })
  y += 12
  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(7)
  pdf.setTextColor(71, 85, 105)
  const chargeTotals = `Rent: ${formatCurrency(totals.rent)}  |  Service charge: ${formatCurrency(totals.serviceCharge)}${totals.otherCharges !== 0 ? `  |  Other: ${formatCurrency(totals.otherCharges)}` : ''}`
  pdf.text(pdf.splitTextToSize(chargeTotals, contentWidth - 8) as string[], margin + 4, y)
  if (totals.credits > 0) {
    y += 6
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(8)
    pdf.setTextColor(22, 101, 52)
    pdf.text(`Credits available: ${formatCurrency(totals.credits)}`, margin + 4, y)
  }

  const pageCount = pdf.getNumberOfPages()
  for (let page = 1; page <= pageCount; page += 1) {
    pdf.setPage(page)
    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(7)
    pdf.setTextColor(100, 116, 139)
    pdf.text(`KodiFlow - ${title} - Page ${page} of ${pageCount}`, pageWidth / 2, pageHeight - 7, { align: 'center' })
  }

  const fileDate = new Date().toISOString().slice(0, 10)
  const fileName = `kodiflow-${statusLabel.toLowerCase()}-invoices-${fileDate}.pdf`
  const pdfFile = new File([pdf.output('blob')], fileName, { type: 'application/pdf' })
  return { pdf, pdfFile, fileName }
}
