import { test, expect, type APIRequestContext } from '@playwright/test'
import { NAMESPACE_PREFIX } from './support/env'
import { wipApi, getJson, postJson, eventually } from './support/wip'

// Applies system restores and activates an orphaned grant, which the
// read-only system-auth spec stops short of. Both change the install's auth
// state, and a mirror is stack-wide: it removes every key, grant, reservation
// and attachment created since the backup. So this spec runs only when
// E2E_ALLOW_AUTH_RESTORE names the install under test (E2E_DEPLOYMENT, default
// "default"): only on an install nobody else is using, which is cheap to
// re-create.
//
// One namespace carries the whole story. A group grant is made on it, a system
// backup is taken, and the namespace is deleted (which purges its grants) and
// created again under the same name, which gives it a new namespace id. Then:
// - an upsert Apply writes the archived grant back, orphaned, because the
//   namespace of that name now has another id;
// - Activate on the API Keys page makes the orphan effective;
// - a mirror Apply removes a grant made after the backup.

const deployment = process.env.E2E_DEPLOYMENT ?? 'default'
const allowed = process.env.E2E_ALLOW_AUTH_RESTORE === deployment

interface Grant { subject: string; subject_type: string; permission: string; orphaned?: boolean }

const stamp = Date.now().toString(36)
const NS = `${NAMESPACE_PREFIX}sysr-${stamp}`
const ARCHIVED = `rc-e2e-sysr-archived-${stamp}`
const LATER = `rc-e2e-sysr-later-${stamp}`

async function grantsOn(api: APIRequestContext, ns: string): Promise<Grant[]> {
  return getJson<Grant[]>(api, `/api/registry/namespaces/${encodeURIComponent(ns)}/grants`)
}

async function orphansOn(api: APIRequestContext, ns: string): Promise<Grant[]> {
  const r = await getJson<{ items: Grant[] }>(api, `/api/registry/grants?orphaned=true&namespace=${encodeURIComponent(ns)}&page_size=1000`)
  return r.items
}

async function putNamespace(api: APIRequestContext): Promise<void> {
  const r = await api.put(`/api/registry/namespaces/${encodeURIComponent(NS)}`, {
    data: { description: 'RC E2E system restore apply (disposable)', deletion_mode: 'full' },
  })
  expect(r.ok(), await r.text()).toBe(true)
}

test.describe('system restore apply (changes auth state)', () => {
  test.skip(!allowed, `changes the install's auth state: set E2E_ALLOW_AUTH_RESTORE=${deployment} to run it on this install`)
  test.describe.configure({ mode: 'serial' })
  test.setTimeout(180_000)

  test.afterAll(async () => {
    if (!allowed) return
    const api = await wipApi()
    await api.delete(`/api/registry/namespaces/${encodeURIComponent(NS)}`)
    await api.dispose()
  })

  test('upsert apply writes an orphan, Activate makes it effective, mirror apply removes a later grant', async ({ page }) => {
    const api = await wipApi()

    // The archived state: a namespace with a group grant.
    await putNamespace(api)
    await postJson(api, `/api/registry/namespaces/${encodeURIComponent(NS)}/grants`,
      [{ subject: ARCHIVED, subject_type: 'group', permission: 'read' }])
    const backup = await api.post('/api/registry/system-backup')
    expect(backup.status()).toBe(200)
    const archive = Buffer.from(await backup.text())

    // Delete the namespace (its grants go with it) and create it again: same
    // name, new namespace id.
    const del = await api.delete(`/api/registry/namespaces/${encodeURIComponent(NS)}`)
    expect(del.ok(), await del.text()).toBe(true)
    await eventually(async () => (await api.get(`/api/registry/namespaces/${encodeURIComponent(NS)}`)).status() === 404, 60_000)
    await putNamespace(api)
    expect((await grantsOn(api, NS)).map(g => g.subject)).not.toContain(ARCHIVED)

    // Upsert: dry run, then apply. The archived grant comes back orphaned.
    await page.goto('backup')
    await page.getByRole('button', { name: /System/ }).click()
    await page.getByLabel('System backup file').setInputFiles({ name: 'sys.json', mimeType: 'application/json', buffer: archive })
    await page.getByRole('button', { name: /Dry run/ }).click()
    const dry = page.getByTestId('restore-report').first()
    await expect(dry).toBeVisible()
    await page.getByRole('button', { name: 'Apply upsert' }).click()
    const applied = page.getByRole('status').filter({ hasText: 'Applied (upsert)' })
    await expect(applied).toBeVisible({ timeout: 30_000 })
    await expect.poll(async () => (await orphansOn(api, NS)).map(g => g.subject)).toContain(ARCHIVED)

    // Activate on the API Keys page.
    await page.goto('api-keys')
    const panel = page.getByTestId('orphaned-grants')
    await panel.getByRole('button', { name: `Activate ${ARCHIVED} on ${NS}` }).click()
    await expect(panel.getByTestId(`orphan-${NS}-${ARCHIVED}`)).toHaveCount(0, { timeout: 15_000 })
    expect((await orphansOn(api, NS)).map(g => g.subject)).not.toContain(ARCHIVED)
    const effective = (await grantsOn(api, NS)).find(g => g.subject === ARCHIVED)
    expect(effective?.permission).toBe('read')
    expect(effective?.orphaned ?? false).toBe(false)

    // Mirror: a grant made after the backup is listed for removal, held back
    // until the typed confirmation, then removed by the apply.
    await postJson(api, `/api/registry/namespaces/${encodeURIComponent(NS)}/grants`,
      [{ subject: LATER, subject_type: 'group', permission: 'read' }])
    await page.goto('backup')
    await page.getByRole('button', { name: /System/ }).click()
    await page.getByLabel('System backup file').setInputFiles({ name: 'sys.json', mimeType: 'application/json', buffer: archive })
    await page.getByRole('radio', { name: /mirror/ }).check()
    await page.getByRole('button', { name: /Dry run/ }).click()
    const mirrorDry = page.getByTestId('restore-report').first()
    await expect(mirrorDry).toBeVisible()
    await mirrorDry.getByText('Grants: details').click()
    await expect(mirrorDry).toContainText(LATER)
    const apply = page.getByRole('button', { name: 'Apply mirror' })
    await expect(apply).toBeDisabled()
    await page.getByLabel('Type mirror to confirm').fill('mirror')
    await apply.click()
    await expect(page.getByRole('status').filter({ hasText: 'Applied (mirror)' })).toBeVisible({ timeout: 30_000 })
    expect((await grantsOn(api, NS)).map(g => g.subject)).not.toContain(LATER)

    await api.dispose()
  })
})
