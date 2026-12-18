import { waitForPromiseWithSignal } from '../../../../src/shared/concurrency/abort-signal-reason'
import { secretKeyError, secretKeyParams } from '../bridge/native-capabilities/bridge-secret-keys'
import {
  readStoredCustomKeys,
  removeCustomKey,
  type CustomKey
} from '../../terminal/key-input/terminal-custom-keys'
import { resolveCustomKeyInput } from '../../terminal/key-input/terminal-secret-keys'
import { AppState, Platform } from 'react-native'
import { OrcaSecretKeys } from '../../../modules/orca-secret-keys/src'
import { terminalInputSend } from '../../terminal/host-operations/mobile-terminal-operations'
import {
  buildTerminalSendParams,
  TERMINAL_INPUT_SEND_OPTIONS
} from '../../terminal/input-delivery/terminal-send-request'
import type { SecretKeyRoute } from '../../terminal/key-input/secret-key-route'

let sequence = 0
const TICKET_LIFETIME_MS = 10_000
const unavailable = { ok: false, code: 'ERR_AUTH_UNAVAILABLE' }
const cancelled = { ok: false, code: 'ERR_AUTH_CANCELLED' }
const failed = { ok: false, code: 'ERR_SEND_FAILED' }

// Keep the unlocked bytes in this document's native session until the page confirms its terminal.
export function createSecretKeySession(
  route: (executionHost: string | null) => SecretKeyRoute | null | Promise<SecretKeyRoute | null>,
  deviceToken: () => string | null,
  current: () => boolean,
  openEditor?: (key: CustomKey | undefined, stillCurrent: () => boolean) => boolean,
  readScope?: () => string
) {
  let revision = 0
  let pending:
    | {
        ticket: number
        id: string
        state: 'issued' | 'checking' | 'ready' | 'sending'
        validation: AbortController
        validate: () => Promise<boolean>
        send: () => Promise<{ ok: boolean }>
        timer: ReturnType<typeof setTimeout>
      }
    | undefined
  function clear() {
    if (pending) {
      clearTimeout(pending.timer)
      pending.validation.abort()
    }
    pending = undefined
  }

  async function serve(params: unknown) {
    if (Platform.OS !== 'android' || !OrcaSecretKeys || !current()) {
      return unavailable
    }
    const parsed = secretKeyParams.safeParse(params)
    if (!parsed.success) {
      return unavailable
    }
    const request = parsed.data
    try {
      if ('ticket' in request) {
        const entry = pending
        if (!entry || request.ticket !== entry.ticket) {
          return cancelled
        }
        if (request.action === 'cancel') {
          clear()
          return { ok: true }
        }
        if (request.action === 'validate') {
          if (entry.state !== 'issued') {
            return cancelled
          }
          entry.state = 'checking'
          try {
            const valid = await waitForPromiseWithSignal(entry.validate(), entry.validation.signal)
            if (!valid || pending !== entry) {
              return cancelled
            }
            entry.state = 'ready'
            return { ok: true }
          } catch (error) {
            if (entry.validation.signal.aborted) {
              return cancelled
            }
            throw error
          } finally {
            if (pending === entry && entry.state === 'checking') {
              clear()
            }
          }
        }
        if (entry.state !== 'ready') {
          return cancelled
        }
        entry.state = 'sending'
        try {
          return await entry.send()
        } finally {
          if (pending === entry) {
            clear()
          }
        }
      }
      const requestRevision = revision
      const requestScope = readScope?.()
      const target = await route(request.action === 'authorize' ? request.executionHost : null)
      if (!target?.name.trim()) {
        return cancelled
      }
      const { client, name } = target
      const generation = client.getGeneration?.()
      const connected = client.getLastConnectedAt()
      const path = client.getActivePath?.()
      const token = deviceToken()
      const valid = () =>
        current() &&
        revision === requestRevision &&
        readScope?.() === requestScope &&
        AppState.currentState === 'active' &&
        token !== null &&
        connected !== null &&
        deviceToken() === token &&
        client.getState() === 'connected' &&
        client.getActivePath?.() === path &&
        client.getGeneration?.() === generation &&
        client.getLastConnectedAt() === connected
      if (!valid()) {
        return cancelled
      }
      if (request.action === 'available') {
        return OrcaSecretKeys.canAuthenticate() ? { ok: true } : unavailable
      }
      const keys = await readStoredCustomKeys()
      const key = keys.find((item) => item.id === request.id && item.secret)
      if (!valid()) {
        return cancelled
      }
      if (request.action === 'edit') {
        if (request.id && !key) {
          return { ok: false, code: 'ERR_SECRET_MISSING' }
        }
        return OrcaSecretKeys.canAuthenticate() && openEditor?.(key, valid)
          ? { ok: true }
          : unavailable
      }
      if (!key) {
        return { ok: false, code: 'ERR_SECRET_MISSING' }
      }
      if (request.action === 'delete') {
        if (pending?.id === key.id) {
          clear()
        }
        await removeCustomKey(key.id)
        return { ok: true }
      }
      const { bytes } = await resolveCustomKeyInput(key, name)
      if (!valid()) {
        return cancelled
      }
      clear()
      const ticket = ++sequence
      const expires = Date.now() + TICKET_LIFETIME_MS
      const canSend = () => pending?.ticket === ticket && valid() && Date.now() < expires
      const validation = new AbortController()
      const validate = async () => {
        const stored = (await readStoredCustomKeys()).some(
          (item) => item.id === key.id && item.secret && item.secretStoreId === key.secretStoreId
        )
        const destination = await route(request.executionHost)
        return stored && destination?.client === client && destination.name === name && canSend()
      }
      const send = async () => {
        try {
          if (!(await waitForPromiseWithSignal(validate(), validation.signal))) {
            return cancelled
          }
        } catch (error) {
          if (validation.signal.aborted) {
            return cancelled
          }
          throw error
        }
        let cancelledBeforeWrite = false
        try {
          const reply = await terminalInputSend.request(
            client,
            {
              ...buildTerminalSendParams({
                terminal: request.terminal,
                text: bytes,
                enter: false,
                deviceToken: token
              }),
              requireWriteSettlement: true,
              requireLocalPty: true
            },
            {
              ...TERMINAL_INPUT_SEND_OPTIONS,
              beforeSend: () => {
                if (!canSend()) {
                  cancelledBeforeWrite = true
                  throw new Error('Secret key session expired')
                }
              }
            }
          )
          return terminalInputSend.interpret(reply) === true ? { ok: true } : failed
        } catch {
          return cancelledBeforeWrite ? cancelled : failed
        }
      }
      pending = {
        ticket,
        id: key.id,
        state: 'issued',
        validation,
        validate,
        send,
        timer: setTimeout(clear, TICKET_LIFETIME_MS)
      }
      return { ok: true, ticket }
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? error.code : null
      return { ok: false, code: secretKeyError.safeParse(code).data ?? 'ERR_SECRET_FAILED' }
    }
  }
  return {
    serve,
    dispose: () => {
      revision++
      clear()
    }
  }
}
