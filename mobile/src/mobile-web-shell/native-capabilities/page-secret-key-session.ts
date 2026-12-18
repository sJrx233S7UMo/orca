import { DIRECT_TERMINAL_SECRET_KEY_CAPABILITY } from '../../../../src/shared/terminal/protocol/direct-terminal-secret-key-capability'
import { secretKeyRoute } from '../../terminal/key-input/secret-key-route'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { MobileWebShellBridgeArgs } from '../page-document/use-mobile-web-shell-bridge'
import { createSecretKeySession } from './serve-secret-key'

export function createPageSecretKeySession(
  client: RpcClient,
  name: string,
  read: () => MobileWebShellBridgeArgs,
  deviceToken: () => string | null,
  current: () => boolean
) {
  let pageLocation: string | undefined
  let pageExecutionHost: string | null = null
  const directRoute = () => {
    const nativeExecutionHost = read().route.params?.executionHost
    return (
      (nativeExecutionHost === undefined || nativeExecutionHost === 'local') &&
      (pageExecutionHost === null || pageExecutionHost === 'local')
    )
  }
  const session = createSecretKeySession(
    (executionHost) =>
      secretKeyRoute(client, name, read().hostStatus?.capabilities ?? [], executionHost),
    deviceToken,
    () =>
      current() &&
      read().isFocused() &&
      directRoute() &&
      read().hostStatus?.capabilities?.includes(DIRECT_TERMINAL_SECRET_KEY_CAPABILITY) === true,
    (key, stillCurrent) => read().openSecretKeyEditor(key, stillCurrent),
    () =>
      JSON.stringify([
        read().route.pathname,
        read().route.params?.executionHost,
        read().route.params?.paneKey
      ])
  )
  return {
    ...session,
    onPageLocation: (href: string) => {
      if (href !== pageLocation) {
        pageLocation = href
        try {
          pageExecutionHost = new URL(href, 'https://orca.invalid').searchParams.get(
            'executionHost'
          )
        } catch {
          pageExecutionHost = 'unsupported'
        }
        session.dispose()
      }
      read().onPageLocation(href)
    }
  }
}
