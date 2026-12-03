'use client'

import { useState, useEffect } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { DateInput } from '@/components/ui/DateInput'
import { CurrencyInput } from '@/components/ui/CurrencyInput'
import { ActivityTimeline } from '@/components/activity/ActivityTimeline'
import { 
  ArrowLeft, 
  FileText, 
  XCircle, 
  RefreshCw,
  CheckCircle,
  Loader2,
  AlertCircle,
  User,
  Building2,
  DoorOpen,
  DollarSign,
  CreditCard,
  Edit2,
  Trash2
} from 'lucide-react'
import { LEASE_TYPES, BILLING_FREQUENCIES, getLabelByValue } from '@/utils/constants'
import { formatCurrency, formatDate } from '@/utils/currency'
import { calculateChargeAmountForPeriod, getRenewalTerm } from '@/utils/billing'
import { calculateLeaseCurrentBalance } from '@/utils/lease-balance'

type LeaseBillingFrequency = 'monthly' | 'quarterly' | 'semi_annually' | 'annually'

interface Lease {
  id: string
  tenant_id: string
  tenant_name: string
  tenant_type: string
  unit_id: string
  unit_name: string
  unit_status: string
  property_id: string
  property_name: string
  start_date: string
  end_date: string
  monthly_rent: number
  deposit_amount: number
  rent_due_day: number
  lease_type: string
  billing_frequency: string
  status: string
  notes: string | null
  created_at: string
}

interface Payment {
  id: string
  amount: number
  payment_date: string
  payment_method: string
  invoice_number: string
}

type PaymentQueryRow = Omit<Payment, 'invoice_number'> & {
  rent_invoices: { invoice_number: string | null } | null
}

type LeaseInvoiceBalance = {
  balance: number | null
  status: string
}

type LeaseInvoiceBreakdown = {
  id: string
  invoice_number: string | null
  billing_period_start: string
  billing_period_end: string
  subtotal: number | null
  amount_paid: number | null
  balance: number | null
  due_date: string
  status: string
}

type RecurringCharge = {
  id: string
  charge_name: string
  charge_type: string
  amount: number
  frequency: string
}

type OneTimeCharge = {
  id: string
  charge_name: string
  amount: number
}

function getRouteParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

export default function LeaseDetailPage() {
  const router = useRouter()
  const params = useParams()
  const leaseId = getRouteParam(params.id)
  const [loading, setLoading] = useState(true)
  const [actionLoading, setActionLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [showTerminateConfirm, setShowTerminateConfirm] = useState(false)
  const [showVacantConfirm, setShowVacantConfirm] = useState(false)
  const [showRenewModal, setShowRenewModal] = useState(false)
  
  const [lease, setLease] = useState<Lease | null>(null)
  const [payments, setPayments] = useState<Payment[]>([])
  const [outstandingBalance, setOutstandingBalance] = useState(0)
  const [invoiceBreakdown, setInvoiceBreakdown] = useState<LeaseInvoiceBreakdown[]>([])
  const [recurringCharges, setRecurringCharges] = useState<RecurringCharge[]>([])
  const [pendingOneTimeCharges, setPendingOneTimeCharges] = useState<OneTimeCharge[]>([])
  const [renewData, setRenewData] = useState({
    new_end_date: '',
    new_rent: 0,
    new_billing_frequency: 'monthly' as LeaseBillingFrequency,
    new_service_charge: null as number | null,
  })

  useEffect(() => {
    if (!leaseId) {
      setError('Lease not found')
      setLoading(false)
      return
    }

    fetchLeaseData()
  }, [leaseId])

  useEffect(() => {
    if (!lease || lease.status !== 'expired') return

    const url = new URL(window.location.href)
    const action = url.searchParams.get('action')
    if (action !== 'renew' && action !== 'move-out') return

    if (action === 'renew') setShowRenewModal(true)
    if (action === 'move-out') setShowVacantConfirm(true)

    url.searchParams.delete('action')
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
  }, [lease])

  const fetchLeaseData = async () => {
    const supabase = createClient()
    const { data: { user } } = await supabase.auth.getUser()
    
    if (!user) {
      router.push('/auth/login')
      return
    }

    await supabase.rpc('expire_stale_leases')
    await supabase.rpc('refresh_overdue_invoices')

    // Fetch lease with tenant, unit, property info
    const { data: leaseData } = await supabase
      .from('leases')
      .select(`
        *,
        tenants(id, full_name, business_name, tenant_type),
        units(unit_name, status),
        properties(name)
      `)
      .eq('id', leaseId)
      .eq('user_id', user.id)
      .single()

    if (!leaseData) {
      setError('Lease not found')
      setLoading(false)
      return
    }

    setLease({
      ...leaseData,
      tenant_name: leaseData.tenants?.full_name || leaseData.tenants?.business_name,
      tenant_type: leaseData.tenants?.tenant_type,
      unit_name: leaseData.units?.unit_name,
      unit_status: leaseData.units?.status,
      property_name: leaseData.properties?.name,
    })

    // Set default renew data
    const renewalTerm = getRenewalTerm(leaseData.end_date, leaseData.billing_frequency)
    setRenewData(prev => ({
      ...prev,
      new_end_date: renewalTerm.endDate,
      new_rent: leaseData.monthly_rent,
      new_billing_frequency: leaseData.billing_frequency as LeaseBillingFrequency,
    }))

    // Fetch payments
    const { data: paymentsData } = await supabase
      .from('payments')
      .select(`
        *,
        rent_invoices(invoice_number)
      `)
      .eq('lease_id', leaseId)
      .eq('user_id', user.id)
      .order('payment_date', { ascending: false })

    if (paymentsData) {
      setPayments((paymentsData as PaymentQueryRow[]).map((p) => ({
        ...p,
        invoice_number: p.rent_invoices?.invoice_number ?? '',
      })))
    }

    const { data: invoiceBalances } = await supabase
      .from('rent_invoices')
      .select('id, invoice_number, billing_period_start, billing_period_end, subtotal, amount_paid, balance, due_date, status')
      .eq('lease_id', leaseId)
      .eq('user_id', user.id)
      .neq('status', 'cancelled')
      .order('billing_period_start', { ascending: false })

    const { data: chargeData } = await supabase
      .from('charges')
      .select('id, charge_name, charge_type, amount, frequency')
      .eq('lease_id', leaseId)
      .eq('user_id', user.id)
      .eq('is_active', true)

    const activeCharges = chargeData || []
    const pendingCharges = activeCharges
      .filter((charge) => charge.frequency === 'one_time')
      .map((charge) => ({ id: charge.id, charge_name: charge.charge_name, amount: Number(charge.amount) || 0 }))
    setPendingOneTimeCharges(pendingCharges)
    setOutstandingBalance(calculateLeaseCurrentBalance(
      (invoiceBalances || []) as LeaseInvoiceBalance[],
      pendingCharges,
    ))
    setInvoiceBreakdown((invoiceBalances || []) as LeaseInvoiceBreakdown[])

    const typedCharges = activeCharges.filter((charge) => charge.frequency !== 'one_time') as RecurringCharge[]
    setRecurringCharges(typedCharges)

    const existingServiceCharge = typedCharges.find(c => c.charge_type === 'service_charge')
    setRenewData(prev => ({
      ...prev,
      new_service_charge: existingServiceCharge ? existingServiceCharge.amount : null,
    }))

    setLoading(false)
  }

  const handleTerminate = async () => {
    setActionLoading(true)
    setError('')

    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()

      if (!user) {
        setError('Your session has expired. Sign in again and retry.')
        return
      }

      const today = new Date().toISOString().split('T')[0]
      const { error: updateError } = await supabase
        .from('leases')
        .update({
          status: 'terminated',
          end_date: today,
          updated_at: new Date().toISOString(),
        })
        .eq('id', leaseId)
        .eq('user_id', user.id)

      if (updateError) {
        setError(updateError.message)
        return
      }

      let successMessage = 'Lease terminated successfully.'
      if (lease?.unit_status === 'occupied') {
        const { count, error: activeLeaseError } = await supabase
          .from('leases')
          .select('id', { count: 'exact', head: true })
          .eq('unit_id', lease.unit_id)
          .eq('user_id', user.id)
          .in('status', ['active', 'expired'])

        if (activeLeaseError || count === null) {
          setError('The lease ended, but unit availability could not be checked. Verify the unit status before offering it.')
        } else if (count === 0) {
          const { error: unitError } = await supabase
            .from('units')
            .update({ status: 'vacant', updated_at: new Date().toISOString() })
            .eq('id', lease.unit_id)
            .eq('user_id', user.id)
            .eq('status', 'occupied')

          if (unitError) {
            setError('The lease ended, but the unit could not be marked vacant. Update its status after confirming move-out.')
          }
        } else {
          successMessage = 'Lease terminated. The unit remains occupied because another active or expired lease is linked to it.'
        }
      }

      setSuccess(successMessage)
      setShowTerminateConfirm(false)
      await fetchLeaseData()
    } catch (terminationError) {
      setError(terminationError instanceof Error ? terminationError.message : 'The lease could not be terminated.')
    } finally {
      setActionLoading(false)
    }
  }

  const handleMarkUnitVacant = async () => {
    if (!lease || !['expired', 'terminated'].includes(lease.status)) {
      setError('Only an expired or terminated lease can be closed out this way.')
      return
    }

    setActionLoading(true)
    setError('')
    setSuccess('')

    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()

      if (!user) {
        setError('Your session has expired. Sign in again and retry.')
        return
      }

      if (lease.status === 'expired') {
        const { data: updatedLease, error: leaseError } = await supabase
          .from('leases')
          .update({ status: 'terminated', updated_at: new Date().toISOString() })
          .eq('id', lease.id)
          .eq('user_id', user.id)
          .eq('status', 'expired')
          .select('id')
          .maybeSingle()

        if (leaseError || !updatedLease) {
          setError(leaseError?.message || 'The lease changed before move-out was confirmed. Refresh and review it.')
          return
        }

        const { data: unitData } = await supabase
          .from('units')
          .select('status')
          .eq('id', lease.unit_id)
          .eq('user_id', user.id)
          .maybeSingle()
        const unitStatus = unitData?.status || lease.unit_status

        setLease({ ...lease, status: 'terminated', unit_status: unitStatus })
        setShowVacantConfirm(false)
        setSuccess(unitStatus === 'vacant'
          ? 'Move-out confirmed. The unit is vacant, and this lease and its financial history are preserved.'
          : unitStatus === 'occupied'
            ? 'Move-out recorded. The unit remains occupied because another active or expired lease is linked to it.'
            : `Move-out recorded. The unit remains ${unitStatus.replaceAll('_', ' ')}; review its availability before creating a lease.`)
        return
      }

      if (lease.unit_status !== 'occupied') {
        setError('The unit status changed. Refresh and review the unit before marking it vacant.')
        return
      }

      const { data: otherOpenLeases, error: activeLeaseError } = await supabase
        .from('leases')
        .select('id')
        .eq('unit_id', lease.unit_id)
        .eq('user_id', user.id)
        .in('status', ['active', 'expired'])
        .neq('id', lease.id)
        .limit(1)

      if (activeLeaseError || !otherOpenLeases) {
        setError('Could not verify whether another active or expired lease uses this unit. No changes were made.')
        return
      }

      if (otherOpenLeases.length > 0) {
        setError('This unit still has another active or expired lease. Review its lease records before marking the unit vacant.')
        return
      }

      const { data: updatedUnit, error: unitError } = await supabase
        .from('units')
        .update({ status: 'vacant', updated_at: new Date().toISOString() })
        .eq('id', lease.unit_id)
        .eq('user_id', user.id)
        .eq('status', 'occupied')
        .select('id')
        .maybeSingle()

      if (unitError || !updatedUnit) {
        setError(unitError?.message || 'The unit status changed before this action completed. Refresh and review the unit.')
        return
      }

      setLease({ ...lease, unit_status: 'vacant' })
      setShowVacantConfirm(false)
      setSuccess('Move-out confirmed. The lease, invoices, payments, and balance remain unchanged.')
    } catch (vacancyError) {
      setError(vacancyError instanceof Error ? vacancyError.message : 'The unit could not be marked vacant.')
    } finally {
      setActionLoading(false)
    }
  }

  const handleRenew = async () => {
    setActionLoading(true)
    setError('')

    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()

      if (!user || !lease) {
        setError('You must be logged in')
        return
      }

      const { data: otherActiveLeases, error: availabilityError } = await supabase
        .from('leases')
        .select('id')
        .eq('unit_id', lease.unit_id)
        .eq('user_id', user.id)
        .eq('status', 'active')
        .neq('id', lease.id)
        .limit(1)

      if (availabilityError || !otherActiveLeases) {
        setError('Could not verify whether this unit is available for renewal. No changes were made.')
        return
      }

      if (otherActiveLeases.length > 0) {
        setError('This unit already has another active lease. Review the unit before renewing this lease.')
        return
      }

      const { data: renewalResult, error: renewError } = await supabase.rpc('renew_lease', {
        p_lease_id: lease.id,
        p_new_end_date: renewData.new_end_date,
        p_new_rent: renewData.new_rent,
        p_new_billing_frequency: renewData.new_billing_frequency,
        p_new_service_charge: renewData.new_service_charge,
      })

      if (renewError || !renewalResult?.[0]) {
        setError(renewError?.message || 'Lease was not renewed')
      } else {
        setSuccess('Lease renewed successfully')
        setShowRenewModal(false)
        router.push(`/leases/${renewalResult[0].new_lease_id}`)
      }
    } catch (renewalError) {
      setError(renewalError instanceof Error ? renewalError.message : 'The lease could not be renewed.')
    } finally {
      setActionLoading(false)
    }
  }

  const deleteLease = async () => {
    if (!lease) return
    if (!confirm('Delete this lease? Related invoices and payments may also be deleted by the database. This cannot be undone.')) return

    setActionLoading(true)
    setError('')

    const supabase = createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      setError('You must be logged in')
      setActionLoading(false)
      return
    }

    const { error: deleteError } = await supabase
      .from('leases')
      .delete()
      .eq('id', leaseId)
      .eq('user_id', user.id)

    if (deleteError) {
      setError(deleteError.message)
      setActionLoading(false)
      return
    }

    await supabase
      .from('units')
      .update({ status: 'vacant', updated_at: new Date().toISOString() })
      .eq('id', lease.unit_id)
      .eq('user_id', user.id)

    router.push('/leases')
    router.refresh()
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="h-8 w-8 animate-spin text-primary-600" />
      </div>
    )
  }

  if (!lease) {
    return (
      <div className="text-center py-12">
        <AlertCircle className="h-12 w-12 text-danger-500 mx-auto mb-4" />
        <h2 className="text-xl font-semibold text-gray-900">Lease not found</h2>
        <Link href="/leases" className="btn-primary mt-4 inline-flex">
          Back to Leases
        </Link>
      </div>
    )
  }

  const isActive = lease.status === 'active'
  const isExpired = lease.status === 'expired'
  const isTerminated = lease.status === 'terminated'
  const canRenew = isActive || isExpired
  const canConfirmMoveOut = isExpired || (isTerminated && lease.unit_status === 'occupied')
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const leaseEndDate = new Date(`${lease.end_date}T00:00:00`)
  const daysUntilExpiry = Math.round((leaseEndDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24))
  const renewalTerm = getRenewalTerm(lease.end_date, renewData.new_billing_frequency)
  const renewalRecurringCharges = recurringCharges.reduce(
    (sum, charge) => {
      const amount = charge.charge_type === 'service_charge' && renewData.new_service_charge !== null
        ? renewData.new_service_charge
        : charge.amount
      return sum + calculateChargeAmountForPeriod(amount, charge.frequency, renewData.new_billing_frequency)
    },
    0
  )
  const renewalBaseInvoiceTotal = renewData.new_rent * renewalTerm.months + renewalRecurringCharges
  const renewalFirstInvoiceTotal = Math.max(renewalBaseInvoiceTotal + outstandingBalance, 0)
  const carryForwardType = outstandingBalance > 0 ? 'Opening Balance' : outstandingBalance < 0 ? 'Opening Credit' : 'No Carry Forward'
  const carryForwardDescription = outstandingBalance > 0
    ? 'If this lease is renewed, unpaid invoice balances will be added to the renewed lease.'
    : outstandingBalance < 0
      ? 'If this lease is renewed, its overpaid credit will reduce the renewed lease.'
      : 'If renewed, this lease is settled and will start clean.'
  const carryForwardTone = outstandingBalance > 0
    ? 'border-amber-200 bg-amber-50 text-amber-800'
    : outstandingBalance < 0
      ? 'border-success-200 bg-success-50 text-success-800'
      : 'border-slate-200 bg-slate-50 text-slate-700'
  const openInvoiceBreakdown = invoiceBreakdown.filter((invoice) => (invoice.balance || 0) !== 0 || invoice.status === 'transferred')
  const pendingOneTimeTotal = pendingOneTimeCharges.reduce((total, charge) => total + charge.amount, 0)
  const totalInvoiced = invoiceBreakdown
    .filter((invoice) => !['cancelled', 'transferred'].includes(invoice.status))
    .reduce((sum, invoice) => sum + (invoice.subtotal || 0), 0)
  const totalPaid = invoiceBreakdown
    .filter((invoice) => !['cancelled', 'transferred'].includes(invoice.status))
    .reduce((sum, invoice) => sum + (invoice.amount_paid || 0), 0)
  const getInvoiceStatusTone = (status: string) => {
    switch (status) {
      case 'paid': return 'bg-success-100 text-success-800'
      case 'overdue': return 'bg-danger-100 text-danger-800'
      case 'partially_paid': return 'bg-amber-100 text-amber-800'
      case 'transferred': return 'bg-purple-100 text-purple-800'
      default: return 'bg-warning-100 text-warning-800'
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="page-header">
        <div className="flex items-center">
          <Link href="/leases" className="mr-4 p-2 rounded-lg hover:bg-gray-100">
            <ArrowLeft className="h-5 w-5 text-gray-500" />
          </Link>
          <div className="flex items-center">
            <div className="h-12 w-12 rounded-lg bg-primary-100 flex items-center justify-center mr-4">
              <FileText className="h-6 w-6 text-primary-600" />
            </div>
            <div>
              <div className="flex items-center space-x-3">
                <h1 className="page-title">Lease Agreement</h1>
                <span className={`badge ${
                  lease.status === 'active' ? 'bg-success-100 text-success-800' :
                  lease.status === 'expired' ? 'bg-danger-100 text-danger-800' :
                  lease.status === 'terminated' ? 'bg-gray-100 text-gray-800' :
                  'bg-blue-100 text-blue-800'
                }`}>
                  {lease.status}
                </span>
              </div>
              <p className="text-gray-500">
                {lease.property_name} • {lease.unit_name}
              </p>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Link href={`/leases/${leaseId}/edit`} className="btn-secondary">
            <Edit2 className="h-4 w-4 mr-2" />
            Edit
          </Link>
          <button onClick={deleteLease} disabled={actionLoading} className="btn-danger">
            <Trash2 className="h-4 w-4 mr-2" />
            Delete
          </button>
          {canRenew && (
            <>
              <button 
                onClick={() => setShowRenewModal(true)}
                className="btn-primary"
              >
                <RefreshCw className="h-4 w-4 mr-2" />
                Renew
              </button>
              {isActive && (
              <button 
                onClick={() => setShowTerminateConfirm(true)}
                className="btn-danger"
              >
                <XCircle className="h-4 w-4 mr-2" />
                Terminate
              </button>
              )}
            </>
          )}
          {canConfirmMoveOut && (
            <button
              onClick={() => {
                setError('')
                setShowVacantConfirm(true)
              }}
              disabled={actionLoading}
              className="btn-secondary min-h-11"
              aria-label={isExpired ? 'Confirm tenant move-out' : 'Mark unit vacant'}
            >
              <DoorOpen className="mr-2 h-4 w-4" />
              {isExpired ? 'Confirm Move-Out' : 'Mark Vacant'}
            </button>
          )}
          {isTerminated && lease.unit_status === 'vacant' && (
            <Link href={`/leases/new?unit=${lease.unit_id}`} className="btn-primary min-h-11">
              <RefreshCw className="h-4 w-4 mr-2" />
              Create New Lease
            </Link>
          )}
          {!canRenew && !isTerminated && (
            <Link href={`/leases/new?tenant=${lease.tenant_id}&unit=${lease.unit_id}`} className="btn-primary">
              <RefreshCw className="h-4 w-4 mr-2" />
              Renew / New Lease
            </Link>
          )}
        </div>
      </div>

      {error && !showVacantConfirm && (
        <div className="bg-danger-50 border border-danger-200 text-danger-700 px-4 py-3 rounded-lg">
          {error}
        </div>
      )}

      {success && (
        <div className="bg-success-50 border border-success-200 text-success-700 px-4 py-3 rounded-lg">
          {success}
        </div>
      )}

      {/* Expiry Warning */}
      {isActive && daysUntilExpiry <= 90 && daysUntilExpiry > 0 && (
        <div className="bg-warning-50 border border-warning-200 rounded-lg p-4 flex items-center">
          <AlertCircle className="h-5 w-5 text-warning-600 mr-3" />
          <div>
            <p className="font-medium text-warning-800">
              Lease expires in {daysUntilExpiry} days
            </p>
            <p className="text-sm text-warning-600">
              Consider renewing the lease or preparing for tenant change.
            </p>
          </div>
        </div>
      )}

      {isExpired && (
        <section aria-labelledby="lease-next-step-title" className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-950">
          <h2 id="lease-next-step-title" className="font-semibold">Choose what happens next</h2>
          <p className="mt-1 text-sm">
            Renew the lease if the tenant is staying, or confirm move-out after they hand back the unit. The outstanding balance stays with this lease unless you renew it and accept the carry-forward preview.
          </p>
          {lease.unit_status === 'vacant' && (
            <p className="mt-2 text-sm font-medium">
              The unit is currently marked vacant, but that does not confirm a move-out for this lease. Choose Renew or Confirm Move-Out below.
            </p>
          )}
        </section>
      )}

      {isTerminated && (
        <div className={`rounded-lg border p-4 ${lease.unit_status === 'vacant' ? 'border-success-200 bg-success-50 text-success-800' : lease.unit_status === 'occupied' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>
          <p className="font-semibold">
            {lease.unit_status === 'vacant' ? 'Move-out completed' : lease.unit_status === 'occupied' ? 'Confirm move-out before releasing this unit' : `Unit status: ${lease.unit_status.replaceAll('_', ' ')}`}
          </p>
          <p className="mt-1 text-sm">
            {lease.unit_status === 'vacant'
              ? 'The unit is available for a new lease. This ended lease and its financial history are preserved.'
              : lease.unit_status === 'occupied'
                ? 'After the tenant returns possession, mark the unit vacant. Any unpaid balance stays with this lease and is not charged to a new tenant.'
                : 'This unit status is preserved. Review the unit before making it available for a new lease.'}
          </p>
        </div>
      )}

      {canRenew && (
        <div className={`rounded-xl border p-4 ${carryForwardTone}`}>
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div>
              <p className="text-sm font-semibold">{lease.status === 'expired' ? 'Balance if the same tenant renews' : 'Renewal Carry-Forward Status'}</p>
              <p className="mt-1 text-sm">{carryForwardDescription}</p>
            </div>
            <div className="rounded-lg bg-white/70 px-4 py-3 text-right shadow-sm ring-1 ring-black/5">
              <p className="text-xs font-semibold uppercase tracking-wide">{carryForwardType}</p>
              <p className="text-lg font-bold">
                {outstandingBalance === 0 ? formatCurrency(0) : formatCurrency(Math.abs(outstandingBalance))}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Main Info Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {/* Tenant Card */}
        <div className="card">
          <div className="p-6">
            <div className="flex items-center mb-4">
              <div className="h-10 w-10 rounded-full bg-primary-100 flex items-center justify-center mr-3">
                <User className="h-5 w-5 text-primary-600" />
              </div>
              <div>
                <p className="text-sm text-gray-500">Tenant</p>
                <p className="font-semibold">{lease.tenant_name}</p>
              </div>
            </div>
            <Link 
              href={`/tenants/${lease.tenant_id}`}
              className="text-primary-600 hover:underline text-sm"
            >
              View Tenant →
            </Link>
          </div>
        </div>

        {/* Property Card */}
        <div className="card">
          <div className="p-6">
            <div className="flex items-center mb-4">
              <div className="h-10 w-10 rounded-lg bg-success-100 flex items-center justify-center mr-3">
                <Building2 className="h-5 w-5 text-success-600" />
              </div>
              <div>
                <p className="text-sm text-gray-500">Property</p>
                <p className="font-semibold">{lease.property_name}</p>
                <p className="text-sm text-gray-500">Unit: {lease.unit_name}</p>
              </div>
            </div>
            <Link 
              href={`/properties/${lease.property_id}`}
              className="text-primary-600 hover:underline text-sm"
            >
              View Property →
            </Link>
            <Link 
              href={`/units/${lease.unit_id}`}
              className="ml-4 text-primary-600 hover:underline text-sm"
            >
              View Unit →
            </Link>
          </div>
        </div>

        {/* Rent Card */}
        <div className="card">
          <div className="p-6">
            <div className="flex items-center mb-4">
              <div className="h-10 w-10 rounded-lg bg-warning-100 flex items-center justify-center mr-3">
                <DollarSign className="h-5 w-5 text-warning-600" />
              </div>
              <div>
                <p className="text-sm text-gray-500">Monthly Rent</p>
                <p className="text-xl font-bold">{formatCurrency(lease.monthly_rent)}</p>
              </div>
            </div>
            <p className="text-sm text-gray-500">
              Due on day {lease.rent_due_day} of each month
            </p>
          </div>
        </div>

        <div className="card">
          <div className="p-6">
            <div className="flex items-center mb-4">
              <div className={`h-10 w-10 rounded-lg flex items-center justify-center mr-3 ${
                outstandingBalance > 0 ? 'bg-danger-100' : outstandingBalance < 0 ? 'bg-success-100' : 'bg-slate-100'
              }`}>
                <CreditCard className={`h-5 w-5 ${
                  outstandingBalance > 0 ? 'text-danger-600' : outstandingBalance < 0 ? 'text-success-600' : 'text-slate-600'
                }`} />
              </div>
              <div>
                <p className="text-sm text-gray-500">Current Balance</p>
                <p className={`text-xl font-bold ${
                  outstandingBalance > 0 ? 'text-danger-600' : outstandingBalance < 0 ? 'text-success-600' : 'text-slate-900'
                }`}>
                  {formatCurrency(Math.abs(outstandingBalance))}
                </p>
              </div>
            </div>
            <p className="text-sm text-gray-500">
              {pendingOneTimeTotal !== 0
                ? 'Includes an opening balance or credit not yet on an invoice'
                : outstandingBalance > 0 ? 'Tenant owes on this lease' : outstandingBalance < 0 ? 'Tenant has credit on this lease' : 'All invoices settled'}
            </p>
          </div>
        </div>
      </div>

      {/* Lease Details */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="card">
          <div className="card-header">
            <h3 className="text-lg font-semibold">Lease Details</h3>
          </div>
          <div className="card-body">
            <div className="space-y-4">
              <div className="flex justify-between py-2 border-b border-gray-100">
                <span className="text-gray-500">Lease Type</span>
                <span className="font-medium">{getLabelByValue(LEASE_TYPES, lease.lease_type)}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-gray-100">
                <span className="text-gray-500">Billing Frequency</span>
                <span className="font-medium">{getLabelByValue(BILLING_FREQUENCIES, lease.billing_frequency)}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-gray-100">
                <span className="text-gray-500">Start Date</span>
                <span className="font-medium">{formatDate(lease.start_date)}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-gray-100">
                <span className="text-gray-500">End Date</span>
                <span className={`font-medium ${isExpired ? 'text-danger-600' : ''}`}>
                  {formatDate(lease.end_date)}
                  {isExpired && ' (Expired)'}
                </span>
              </div>
              <div className="flex justify-between py-2 border-b border-gray-100">
                <span className="text-gray-500">Security Deposit</span>
                <span className="font-medium">{formatCurrency(lease.deposit_amount)}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h3 className="text-lg font-semibold">Payment History</h3>
          </div>
          <div className="card-body">
            {payments.length > 0 ? (
              <div className="space-y-3">
                {payments.slice(0, 5).map((payment) => (
                  <div key={payment.id} className="flex items-center justify-between py-2 border-b border-gray-100">
                    <div>
                      <p className="font-medium text-sm">{formatDate(payment.payment_date)}</p>
                      <p className="text-xs text-gray-500">{payment.invoice_number}</p>
                    </div>
                    <span className="text-success-600 font-medium">
                      {formatCurrency(payment.amount)}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-gray-400 text-center py-8">No payments recorded</p>
            )}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div>
              <h3 className="text-lg font-semibold">Remaining Balances</h3>
              <p className="text-sm text-gray-500">Invoice balances and active one-time charges still attached to this lease</p>
            </div>
            <div className="grid grid-cols-3 gap-3 text-right text-sm">
              <div>
                <p className="text-gray-500">Invoiced</p>
                <p className="font-semibold text-slate-900">{formatCurrency(totalInvoiced)}</p>
              </div>
              <div>
                <p className="text-gray-500">Paid</p>
                <p className="font-semibold text-success-700">{formatCurrency(totalPaid)}</p>
              </div>
              <div>
                <p className="text-gray-500">Remaining</p>
                <p className={`font-semibold ${outstandingBalance > 0 ? 'text-danger-700' : outstandingBalance < 0 ? 'text-success-700' : 'text-slate-900'}`}>
                  {formatCurrency(Math.abs(outstandingBalance))}
                </p>
              </div>
            </div>
          </div>
        </div>
        <div className="card-body">
          {openInvoiceBreakdown.length > 0 || pendingOneTimeCharges.length > 0 ? (
            <div className="table-container">
              <table className="table">
                <thead className="table-header">
                  <tr>
                    <th className="table-header-cell">Invoice</th>
                    <th className="table-header-cell">Payment Period</th>
                    <th className="table-header-cell">Amount</th>
                    <th className="table-header-cell">Paid</th>
                    <th className="table-header-cell">Remaining</th>
                    <th className="table-header-cell">Status</th>
                  </tr>
                </thead>
                <tbody className="table-body">
                  {openInvoiceBreakdown.map((invoice) => {
                    const remaining = invoice.balance || 0
                    return (
                      <tr key={invoice.id} className="hover:bg-gray-50">
                        <td className="table-cell">
                          <Link href={`/invoices/${invoice.id}`} className="font-medium text-primary-600 hover:underline">
                            {invoice.invoice_number || 'Draft invoice'}
                          </Link>
                          <p className="text-xs text-gray-500">Due {formatDate(invoice.due_date)}</p>
                        </td>
                        <td className="table-cell">
                          <p>{formatDate(invoice.billing_period_start)}</p>
                          <p className="text-xs text-gray-500">to {formatDate(invoice.billing_period_end)}</p>
                        </td>
                        <td className="table-cell">{formatCurrency(invoice.subtotal || 0)}</td>
                        <td className="table-cell text-success-700">{formatCurrency(invoice.amount_paid || 0)}</td>
                        <td className={`table-cell font-semibold ${remaining > 0 ? 'text-danger-700' : remaining < 0 ? 'text-success-700' : 'text-slate-700'}`}>
                          {remaining === 0 ? formatCurrency(0) : formatCurrency(Math.abs(remaining))}
                          {remaining < 0 && <span className="ml-1 text-xs">credit</span>}
                        </td>
                        <td className="table-cell">
                          <span className={`badge ${getInvoiceStatusTone(invoice.status)}`}>
                            {invoice.status.replace('_', ' ')}
                          </span>
                        </td>
                      </tr>
                    )
                  })}
                  {pendingOneTimeCharges.map((charge) => (
                    <tr key={`pending-${charge.id}`} className="bg-amber-50/70">
                      <td className="table-cell font-medium text-amber-900">{charge.charge_name}<p className="text-xs font-normal text-amber-800">Not invoiced yet</p></td>
                      <td className="table-cell text-slate-600">Will appear on next invoice</td>
                      <td className="table-cell">{formatCurrency(charge.amount)}</td>
                      <td className="table-cell text-success-700">{formatCurrency(0)}</td>
                      <td className={`table-cell font-semibold ${charge.amount > 0 ? 'text-danger-700' : 'text-success-700'}`}>{formatCurrency(Math.abs(charge.amount))}</td>
                      <td className="table-cell"><span className="badge bg-amber-100 text-amber-800">Unbilled</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center">
              <CheckCircle className="mx-auto mb-3 h-8 w-8 text-success-600" />
              <p className="font-semibold text-slate-900">No remaining balance on this lease</p>
              <p className="mt-1 text-sm text-gray-500">All active invoice balances are settled or none have been generated yet.</p>
            </div>
          )}
        </div>
      </div>

      {lease.notes && (
        <div className="card">
          <div className="p-6">
            <h3 className="text-lg font-semibold mb-2">Notes</h3>
            <p className="text-gray-600">{lease.notes}</p>
          </div>
        </div>
      )}

      {/* Terminate Confirmation Modal */}
      {showTerminateConfirm && (
        <div className="mobile-dialog-overlay fixed inset-0 z-50 bg-black bg-opacity-50">
          <div className="mobile-dialog-panel w-full max-w-md rounded-lg bg-white p-6">
            <div className="flex items-center mb-4">
              <AlertCircle className="h-6 w-6 text-danger-500 mr-2" />
              <h3 className="text-lg font-medium text-gray-900">Terminate Lease</h3>
            </div>
            <p className="text-gray-600 mb-6">
              Are you sure you want to terminate this lease for <strong>{lease.tenant_name}</strong>?
              <br /><br />
              The lease will end today ({formatDate(new Date().toISOString())}). The unit will be marked vacant only if no other active lease uses it; existing maintenance or reserved status is preserved.
              <br /><br />
              This action cannot be undone.
            </p>
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <button 
                onClick={() => setShowTerminateConfirm(false)}
                className="btn-secondary min-h-11 w-full sm:w-auto"
                disabled={actionLoading}
              >
                Cancel
              </button>
              <button 
                onClick={handleTerminate}
                className="btn-danger min-h-11 w-full sm:w-auto"
                disabled={actionLoading}
              >
                {actionLoading ? 'Terminating...' : 'Terminate Lease'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showVacantConfirm && (
        <div className="mobile-dialog-overlay fixed inset-0 z-50 bg-black bg-opacity-50" role="dialog" aria-modal="true" aria-labelledby="mark-vacant-title">
          <div className="mobile-dialog-panel w-full max-w-md rounded-lg bg-white p-5 shadow-xl sm:p-6">
            <div className="mb-4 flex items-center gap-2">
              <DoorOpen className="h-6 w-6 text-primary-600" />
              <h3 id="mark-vacant-title" className="text-lg font-semibold text-gray-900">Confirm Tenant Move-Out</h3>
            </div>
            <p className="mb-4 text-sm text-gray-700">
              {lease.status === 'expired'
                ? <>Confirm that <strong>{lease.tenant_name}</strong> has handed over <strong>{lease.unit_name}</strong> and is not renewing this lease.</>
                : <>Confirm that <strong>{lease.tenant_name}</strong> has handed over <strong>{lease.unit_name}</strong> following early termination.</>}
            </p>
            <div className="mb-5 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
              Confirming move-out closes this lease and marks the unit vacant only when no other active or expired lease remains. The invoices, payments, security deposit, and any remaining balance stay in this lease history; no balance is transferred to a new tenant.
            </div>
            {error && <p role="alert" className="mb-3 text-sm text-danger-700">{error}</p>}
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <button
                onClick={() => setShowVacantConfirm(false)}
                className="btn-secondary min-h-11 w-full sm:w-auto"
                disabled={actionLoading}
              >
                Cancel
              </button>
              <button
                onClick={handleMarkUnitVacant}
                className="btn-primary min-h-11 w-full sm:w-auto"
                disabled={actionLoading}
              >
                {actionLoading ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Confirming move-out...</> : 'Confirm Move-Out'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Renew Modal */}
      {showRenewModal && (
        <div className="mobile-dialog-overlay fixed inset-0 z-50 bg-black bg-opacity-50" role="dialog" aria-modal="true" aria-labelledby="renew-lease-title">
          <div className="mobile-dialog-panel flex w-full max-w-2xl flex-col overflow-hidden rounded-lg bg-white shadow-2xl">
            <div className="flex shrink-0 items-center border-b border-slate-200 px-5 py-4">
              <RefreshCw className="h-6 w-6 text-primary-500 mr-2" />
              <h3 id="renew-lease-title" className="text-lg font-medium text-gray-900">Renew Lease</h3>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
            <p className="text-gray-600 mb-4">
              Renew lease for <strong>{lease.tenant_name}</strong> at {lease.property_name} - {lease.unit_name}
            </p>
            <div className="mb-4 rounded-xl border border-slate-200 bg-white p-4 text-sm">
              <div className="mb-3 flex items-center justify-between gap-3">
                <p className="font-semibold text-slate-900">Current Lease Details</p>
                <span className={`badge ${
                  lease.status === 'active' ? 'bg-success-100 text-success-800' :
                  lease.status === 'expired' ? 'bg-danger-100 text-danger-800' :
                  'bg-blue-100 text-blue-800'
                }`}>
                  {lease.status}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <p className="text-slate-500">Tenant</p>
                  <p className="font-semibold text-slate-900">{lease.tenant_name}</p>
                </div>
                <div>
                  <p className="text-slate-500">Unit</p>
                  <p className="font-semibold text-slate-900">{lease.unit_name}</p>
                </div>
                <div>
                  <p className="text-slate-500">Current period</p>
                  <p className="font-semibold text-slate-900">{formatDate(lease.start_date)} to {formatDate(lease.end_date)}</p>
                </div>
                <div>
                  <p className="text-slate-500">Billing</p>
                  <p className="font-semibold text-slate-900">{getLabelByValue(BILLING_FREQUENCIES, lease.billing_frequency)}</p>
                </div>
                <div>
                  <p className="text-slate-500">Monthly rent</p>
                  <p className="font-semibold text-slate-900">{formatCurrency(lease.monthly_rent)}</p>
                </div>
                <div>
                  <p className="text-slate-500">Service charge</p>
                  <p className="font-semibold text-slate-900">{formatCurrency(renewData.new_service_charge || 0)}</p>
                </div>
                <div>
                  <p className="text-slate-500">Security deposit</p>
                  <p className="font-semibold text-slate-900">{formatCurrency(lease.deposit_amount)}</p>
                </div>
                <div>
                  <p className="text-slate-500">Due day</p>
                  <p className="font-semibold text-slate-900">Day {lease.rent_due_day}</p>
                </div>
              </div>
            </div>
            <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
              <p className="mb-3 font-semibold text-slate-900">Renewal Preview</p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <p className="text-slate-500">Natural new start</p>
                  <p className="font-semibold text-slate-900">{formatDate(renewalTerm.startDate)}</p>
                </div>
                <div>
                  <p className="text-slate-500">Renewal billing</p>
                  <p className="font-semibold text-slate-900">{getLabelByValue(BILLING_FREQUENCIES, renewData.new_billing_frequency)}</p>
                </div>
                <div>
                  <p className="text-slate-500">Natural end date</p>
                  <p className="font-semibold text-slate-900">{formatDate(renewalTerm.endDate)}</p>
                </div>
                <div>
                  <p className="text-slate-500">Recurring charges</p>
                  <p className="font-semibold text-slate-900">{formatCurrency(renewalRecurringCharges)}</p>
                </div>
                <div>
                  <p className="text-slate-500">First invoice preview</p>
                  <p className="font-semibold text-primary-700">{formatCurrency(renewalFirstInvoiceTotal)}</p>
                </div>
              </div>
              <div className="mt-4 rounded-lg bg-white p-3 text-xs text-slate-600 ring-1 ring-slate-200">
                <div className="flex justify-between py-1">
                  <span>New lease charges before carry-forward</span>
                  <span className="font-semibold text-slate-900">{formatCurrency(renewalBaseInvoiceTotal)}</span>
                </div>
                <div className="flex justify-between py-1">
                  <span>{carryForwardType}</span>
                  <span className={`font-semibold ${outstandingBalance > 0 ? 'text-amber-700' : outstandingBalance < 0 ? 'text-success-700' : 'text-slate-700'}`}>
                    {outstandingBalance > 0 ? '+' : outstandingBalance < 0 ? '-' : ''}
                    {formatCurrency(Math.abs(outstandingBalance))}
                  </span>
                </div>
                <div className="mt-1 flex justify-between border-t border-slate-200 pt-2 font-semibold">
                  <span>Expected first invoice after renewal</span>
                  <span className="text-primary-700">{formatCurrency(renewalFirstInvoiceTotal)}</span>
                </div>
              </div>
            </div>
            
            <div className="space-y-4 mb-6">
              <div className="form-group">
                <label htmlFor="renew_billing_frequency" className="label">Renewal Billing Frequency</label>
                <select
                  id="renew_billing_frequency"
                  className="input"
                  value={renewData.new_billing_frequency}
                  onChange={(event) => {
                    const nextFrequency = event.target.value as LeaseBillingFrequency
                    const nextTerm = getRenewalTerm(lease.end_date, nextFrequency)
                    setRenewData({
                      ...renewData,
                      new_billing_frequency: nextFrequency,
                      new_end_date: nextTerm.endDate,
                    })
                  }}
                >
                  {BILLING_FREQUENCIES.map((frequency) => (
                    <option key={frequency.value} value={frequency.value}>
                      {frequency.label}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-sm text-gray-500">
                  Defaults to the old lease. Choosing a frequency calculates the natural end date; you can still set a different agreed end date below.
                </p>
              </div>
              <div className="form-group">
                <DateInput
                  id="renew_end_date"
                  label="New End Date"
                  value={renewData.new_end_date}
                  min={lease.end_date}
                  onChange={(value) => setRenewData({ ...renewData, new_end_date: value })}
                />
              </div>
              
              <CurrencyInput id="renew_new_rent" label="New Monthly Rent (TZS)" value={renewData.new_rent} onChange={(value) => setRenewData({ ...renewData, new_rent: value })} />

              {renewData.new_service_charge !== null && (
                <CurrencyInput id="renew_new_service_charge" label="New Service Charge (TZS)" value={renewData.new_service_charge} onChange={(value) => setRenewData({ ...renewData, new_service_charge: value })} />
              )}

              {outstandingBalance !== 0 && (
                <div className={`rounded-xl border p-4 ${outstandingBalance > 0 ? 'border-amber-200 bg-amber-50' : 'border-success-200 bg-success-50'}`}>
                  <p className={`text-sm font-semibold ${outstandingBalance > 0 ? 'text-amber-800' : 'text-success-800'}`}>
                    {outstandingBalance > 0 ? 'Opening Balance' : 'Opening Credit'}
                  </p>
                  <p className={`mt-1 text-sm ${outstandingBalance > 0 ? 'text-amber-700' : 'text-success-700'}`}>
                    {outstandingBalance > 0
                      ? `${formatCurrency(outstandingBalance)} unpaid from this lease becomes an Opening Balance on the new lease. The old open invoices are transferred so the balance is collected in one place.`
                      : `${formatCurrency(Math.abs(outstandingBalance))} overpaid on this lease becomes an Opening Credit on the new lease and reduces its first invoice.`}
                  </p>
                </div>
              )}
            </div>

            </div>

            <div className="shrink-0 border-t border-slate-200 bg-white px-4 py-3 sm:px-5">
            {error && <p role="alert" className="mb-2 max-h-16 overflow-y-auto text-sm text-danger-700">{error}</p>}
            <div className="grid grid-cols-2 gap-3">
              <button 
                onClick={() => setShowRenewModal(false)}
                className="btn-secondary min-h-11 w-full sm:w-auto"
                disabled={actionLoading}
              >
                Cancel
              </button>
              <button 
                onClick={handleRenew}
                className="btn-primary min-h-11 w-full sm:w-auto"
                disabled={actionLoading}
              >
                {actionLoading ? 'Renewing...' : 'Renew Lease'}
              </button>
            </div>
          </div>
          </div>
        </div>
      )}

      <ActivityTimeline entityType="leases" entityId={lease.id} />
    </div>
  )
}
