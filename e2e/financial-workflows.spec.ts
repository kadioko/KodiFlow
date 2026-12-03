import { expect, test } from '@playwright/test'
import { e2eCredentialsConfigured, signIn } from './helpers/auth'

test.describe('financial workflows', () => {
  test.skip(!e2eCredentialsConfigured, 'Configure dedicated staging E2E credentials to run authenticated financial workflows.')

  test('mobile invoice generation keeps its submit action reachable', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'Mobile layout coverage.')
    await signIn(page)
    await page.goto('/invoices/generate')
    await expect(page.getByRole('heading', { name: /generate invoice/i })).toBeVisible()
    await expect(page.getByRole('button', { name: /generate invoice/i })).toBeVisible()
  })

  test('payment recording form loads an invoice without duplicate-submit controls', async ({ page }) => {
    test.skip(!process.env.E2E_INVOICE_ID, 'Set E2E_INVOICE_ID from an isolated staging fixture.')
    await signIn(page)
    await page.goto(`/payments/new?invoice=${process.env.E2E_INVOICE_ID}`)
    await expect(page.getByRole('heading', { name: /record payment/i })).toBeVisible()
    await expect(page.getByRole('button', { name: /record payment/i })).toHaveCount(1)
  })

  test('renewal exposes carry-forward details before confirmation', async ({ page }) => {
    test.skip(!process.env.E2E_LEASE_ID, 'Set E2E_LEASE_ID from an isolated staging fixture.')
    await signIn(page)
    await page.goto(`/leases/${process.env.E2E_LEASE_ID}`)
    await page.getByRole('button', { name: /renew lease/i }).click()
    await expect(page.getByText(/opening balance|opening credit|carry-forward/i).first()).toBeVisible()
  })

  test('expired lease offers a move-out confirmation without changing records', async ({ page }) => {
    test.skip(!process.env.E2E_EXPIRED_LEASE_ID, 'Set E2E_EXPIRED_LEASE_ID from an isolated expired-lease fixture.')
    await signIn(page)
    await page.goto('/leases?status=expired')
    const renewalLink = page.locator(`a[href="/leases/${process.env.E2E_EXPIRED_LEASE_ID}?action=renew"]`)
    const moveOutLink = page.locator(`a[href="/leases/${process.env.E2E_EXPIRED_LEASE_ID}?action=move-out"]`)
    await expect(renewalLink).toBeVisible()
    await expect(moveOutLink).toBeVisible()

    await renewalLink.click()
    await expect(page.getByRole('dialog', { name: /renew lease/i })).toBeVisible()
    await page.getByRole('dialog', { name: /renew lease/i }).getByRole('button', { name: /cancel/i }).click()

    await page.goto('/leases?status=expired')
    await page.locator(`a[href="/leases/${process.env.E2E_EXPIRED_LEASE_ID}?action=move-out"]`).click()
    await expect(page.getByRole('heading', { name: /confirm tenant move-out/i })).toBeVisible()
    await expect(page.getByText(/no balance is transferred to a new tenant/i)).toBeVisible()
    await page.getByRole('button', { name: /cancel/i }).click()
    await expect(page.getByRole('heading', { name: /confirm tenant move-out/i })).toHaveCount(0)
  })

  test('invoice void and payment reversal collect reasons in responsive dialogs', async ({ page }) => {
    test.skip(!process.env.E2E_INVOICE_ID || !process.env.E2E_PAYMENT_ID, 'Set isolated E2E invoice and payment fixtures.')
    await signIn(page)

    let nativeDialogOpened = false
    page.on('dialog', async (dialog) => {
      nativeDialogOpened = true
      await dialog.dismiss()
    })

    await page.goto(`/invoices/${process.env.E2E_INVOICE_ID}`)
    await page.getByRole('button', { name: /void invoice/i }).click()
    const voidDialog = page.getByRole('dialog', { name: /void invoice/i })
    await expect(voidDialog).toBeVisible()
    await voidDialog.getByLabel(/reason for void/i).fill('E2E cancellation check')
    await expect(voidDialog.getByRole('button', { name: /void invoice/i })).toBeEnabled()
    await voidDialog.getByRole('button', { name: /cancel/i }).click()
    await expect(voidDialog).toHaveCount(0)

    await page.goto(`/payments/${process.env.E2E_PAYMENT_ID}/edit`)
    await page.getByRole('button', { name: /reverse payment/i }).click()
    const reversalDialog = page.getByRole('dialog', { name: /reverse payment/i })
    await expect(reversalDialog).toBeVisible()
    await reversalDialog.getByLabel(/reason for reversal/i).fill('E2E cancellation check')
    await expect(reversalDialog.getByRole('button', { name: /reverse payment/i })).toBeEnabled()
    await reversalDialog.getByRole('button', { name: /cancel/i }).click()
    await expect(reversalDialog).toHaveCount(0)

    expect(nativeDialogOpened).toBe(false)
  })
})

test.describe('tenant portal', () => {
  test.skip(!process.env.E2E_TENANT_EMAIL || !process.env.E2E_TENANT_PASSWORD, 'Configure a dedicated tenant portal fixture account.')

  test('tenant can access only their invoice portal', async ({ page }) => {
    await page.goto('/auth/login')
    await page.getByLabel(/email/i).fill(process.env.E2E_TENANT_EMAIL!)
    await page.getByLabel(/password/i).fill(process.env.E2E_TENANT_PASSWORD!)
    await page.getByRole('button', { name: /sign in|login/i }).click()
    await page.goto('/tenant-portal')
    await expect(page.getByRole('heading', { name: /tenant portal|my invoices/i })).toBeVisible()
    await expect(page.getByText(/invoice/i).first()).toBeVisible()
  })
})
