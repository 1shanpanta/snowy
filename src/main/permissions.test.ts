import type { Session } from 'electron'
import { expect, it, vi } from 'vitest'
import { guardPermissions } from './permissions'

vi.mock('electron', () => ({ dialog: {} }))

it('stores no yes for the screen, from any caller', () => {
  const session = { setPermissionRequestHandler: () => undefined, setPermissionCheckHandler: () => undefined }
  const permissions = guardPermissions(session as unknown as Session, {
    window: vi.fn(),
    refused: () => false,
    agentCanUse: () => false,
    captures: vi.fn()
  })
  permissions.set('https://a.com', 'display-capture', true)
  permissions.set('https://a.com', 'camera', true)
  expect(permissions.answers('https://a.com')).toEqual([['camera', true]])
  permissions.set('https://a.com', 'display-capture', false)
  expect(permissions.answers('https://a.com')).toContainEqual(['display-capture', false])
})
