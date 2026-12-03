'use client'

import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Loader2 } from 'lucide-react'

interface ReasonDialogProps {
  title: string
  description: string
  reasonLabel: string
  confirmLabel: string
  pendingLabel: string
  onCancel: () => void
  onConfirm: (reason: string) => Promise<void>
}

const focusableSelector = 'button:not(:disabled), textarea:not(:disabled), input:not(:disabled), a[href]'

export function ReasonDialog({
  title,
  description,
  reasonLabel,
  confirmLabel,
  pendingLabel,
  onCancel,
  onConfirm,
}: ReasonDialogProps) {
  const dialogId = useId()
  const dialogRef = useRef<HTMLElement>(null)
  const [reason, setReason] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialogRef.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus()

    return () => previousFocus?.focus()
  }, [])

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      if (!pending) onCancel()
      return
    }

    if (event.key !== 'Tab') return
    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(focusableSelector)
    if (!focusable?.length) return

    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmedReason = reason.trim()
    if (!trimmedReason || pending) return

    setPending(true)
    setError('')
    try {
      await onConfirm(trimmedReason)
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Could not complete this action. Please try again.')
    } finally {
      setPending(false)
    }
  }

  return (
    <div
      className="mobile-dialog-overlay fixed inset-0 z-50 bg-slate-950/50 p-3"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !pending) onCancel()
      }}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${dialogId}-title`}
        aria-describedby={`${dialogId}-description`}
        aria-busy={pending}
        className="mobile-dialog-panel w-full max-w-md border border-slate-200 bg-white p-5 shadow-xl sm:p-6"
        onKeyDown={handleKeyDown}
      >
        <form onSubmit={handleSubmit}>
          <h2 id={`${dialogId}-title`} className="text-lg font-semibold text-slate-950">{title}</h2>
          <p id={`${dialogId}-description`} className="mt-2 text-sm text-slate-600">{description}</p>

          <div className="mt-4">
            <label htmlFor={`${dialogId}-reason`} className="mb-1 block text-sm font-medium text-slate-800">{reasonLabel}</label>
            <textarea
              id={`${dialogId}-reason`}
              required
              rows={4}
              maxLength={500}
              autoComplete="off"
              className="input min-h-28 w-full resize-y"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>

          {error && <p role="alert" className="mt-3 border border-danger-200 bg-danger-50 px-3 py-2 text-sm text-danger-700">{error}</p>}

          <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" onClick={onCancel} disabled={pending} className="btn-secondary min-h-11 justify-center">
              Cancel
            </button>
            <button type="submit" disabled={pending || !reason.trim()} className="btn-danger min-h-11 justify-center">
              {pending && <Loader2 aria-hidden="true" className="mr-2 h-4 w-4 animate-spin" />}
              {pending ? pendingLabel : confirmLabel}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}
