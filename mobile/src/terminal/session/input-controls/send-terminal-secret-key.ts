import { useFocusEffect } from 'expo-router'
import { useCallback, useLayoutEffect, useRef } from 'react'
import { translate } from '../../../i18n/mobile-i18n'
import { useWorkspaceExecutionHost } from '../../../navigation/workspace-execution-host'
import { useWorkspaceHostName } from '../../../worktree/execution-hosts/use-workspace-host-name'
import { secretKeyRoute } from '../../key-input/secret-key-route'
import {
  hostStatusProbe,
  readProbedHostCapabilities
} from '../../../transport/connection/host-status-probe-operations'
import { AppState, Platform } from 'react-native'
import { readStoredCustomKeys, type CustomKey } from '../../key-input/terminal-custom-keys'
import type { MobileSessionTerminalWebviewModel } from '../use-mobile-session-terminal-webview'
import { resolveCustomKeyInput, reportSecretKeyError } from '../../key-input/terminal-secret-keys'
import { sendPageSecret } from '../../key-input/terminal-secret-store'
import {
  cancelledInput,
  type NativeInputWrite
} from '../../input-delivery/mobile-terminal-input-owner'
import {
  buildTerminalSendParams,
  TERMINAL_INPUT_SEND_OPTIONS
} from '../../input-delivery/terminal-send-request'
import { terminalInputSend } from '../../host-operations/mobile-terminal-operations'

export function useTerminalSecretKeySender(scope: MobileSessionTerminalWebviewModel) {
  const host = useWorkspaceExecutionHost()
  const name = useWorkspaceHostName(scope.hostId)
  const selection = useRef<AbortController | null>(null)
  const invalidate = useCallback(() => {
    selection.current?.abort()
    selection.current = null
  }, [])
  useFocusEffect(useCallback(() => invalidate, [invalidate]))
  useLayoutEffect(
    () => invalidate,
    [
      invalidate,
      host,
      name,
      scope.activeHandle,
      scope.activeSessionTab?.type,
      scope.client,
      scope.hostId,
      scope.worktreeId
    ]
  )
  return async function sendTerminalSecretKey(
    key: CustomKey,
    targetHandle: string,
    isDeliveryTargetCurrent: () => boolean
  ): Promise<boolean> {
    const {
      client,
      clientRef,
      activeHandleRef,
      activeSessionTabTypeRef,
      connStateRef,
      terminalRefs,
      sendTerminalOrderedInput,
      deviceTokenRef
    } = scope
    if (!client) {
      return false
    }
    if ((host !== undefined && host !== 'local') || scope.workspaceServer || !name.trim()) {
      return false
    }
    selection.current ??= new AbortController()
    const { signal } = selection.current
    const generation = client.getGeneration?.()
    const connectedAt = client.getLastConnectedAt()
    const path = client.getActivePath?.()
    const deviceToken = deviceTokenRef.current
    const current = () =>
      !signal.aborted &&
      isDeliveryTargetCurrent() &&
      clientRef.current === client &&
      activeHandleRef.current === targetHandle &&
      activeSessionTabTypeRef.current === 'terminal' &&
      connStateRef.current === 'connected' &&
      client.getGeneration?.() === generation &&
      client.getLastConnectedAt() === connectedAt &&
      client.getActivePath?.() === path &&
      deviceTokenRef.current === deviceToken &&
      (Platform.OS === 'web' || AppState.currentState === 'active')
    if (!current()) {
      return false
    }
    let interaction = scope.getLiveInteractionGeneration()
    const stillCurrent = () => current() && interaction === scope.getLiveInteractionGeneration()
    const prepare = async () => {
      if (!stillCurrent()) {
        return false
      }
      const flush = scope.flushPendingLiveInputBeforeExternalSend(targetHandle)
      interaction = scope.getLiveInteractionGeneration()
      if (!(await flush) || !stillCurrent()) {
        return false
      }
      terminalRefs.current.get(targetHandle)?.resetPredictiveEcho?.()
      return true
    }
    const deliver = async (input: string | NativeInputWrite) => {
      const nativeWrite = typeof input === 'function' ? input : undefined
      const reply = await sendTerminalOrderedInput(
        client,
        {
          ...buildTerminalSendParams({
            terminal: targetHandle,
            text: typeof input === 'string' ? input : '',
            enter: false,
            deviceToken
          }),
          requireLocalPty: true,
          requireWriteSettlement: true
        },
        TERMINAL_INPUT_SEND_OPTIONS,
        { nativeWrite, cancelIfStale: () => !stillCurrent() }
      ).catch(() => null)
      if (reply === cancelledInput) {
        return false
      }
      if (!reply || terminalInputSend.interpret(reply) !== true) {
        reportSecretKeyError(key, { code: 'ERR_SEND_FAILED' })
        return false
      }
      return true
    }
    try {
      if (sendPageSecret) {
        return await sendPageSecret(
          key.id,
          targetHandle,
          null,
          prepare,
          stillCurrent,
          signal,
          deliver
        )
      }
      if (
        Platform.OS !== 'android' ||
        scope.pairedHostClient !== client ||
        AppState.currentState !== 'active' ||
        (path !== 'lan' && path !== 'tailscale') ||
        connectedAt === null ||
        !deviceToken
      ) {
        return false
      }
      const status = await hostStatusProbe.request(client, {}, TERMINAL_INPUT_SEND_OPTIONS)
      const target = secretKeyRoute(client, name, readProbedHostCapabilities(status) ?? [], null)
      if (!stillCurrent()) {
        return false
      }
      const { bytes } = await resolveCustomKeyInput(key, target.name)
      if (!stillCurrent() || AppState.currentState !== 'active') {
        return false
      }
      const stored = (await readStoredCustomKeys()).some(
        (item) => item.id === key.id && item.secret && item.secretStoreId === key.secretStoreId
      )
      if (!stored || !(await prepare()) || !current()) {
        return false
      }
      return await deliver(bytes)
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ERR_RELAY_UNSUPPORTED') {
        scope.showToast(
          translate(
            'components.customKeyModal.secretRelayUnsupported',
            'Secret keys require a direct connection to an up-to-date paired computer.'
          ),
          4000
        )
        return false
      }
      reportSecretKeyError(key, error)
      return false
    }
  }
}
