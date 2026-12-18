import { DIRECT_TERMINAL_SECRET_KEY_CAPABILITY } from '../../../../src/shared/terminal/protocol/direct-terminal-secret-key-capability'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'

export type SecretKeyRoute = { client: RpcClient; name: string }

export function secretKeyRoute(
  client: RpcClient,
  name: string,
  capabilities: readonly string[],
  executionHost: string | null
): SecretKeyRoute {
  const path = client.getActivePath?.()
  if (
    executionHost !== null ||
    (path !== 'lan' && path !== 'tailscale') ||
    !capabilities.includes(DIRECT_TERMINAL_SECRET_KEY_CAPABILITY)
  ) {
    throw Object.assign(new Error('Secret keys require a supported direct connection'), {
      code: 'ERR_RELAY_UNSUPPORTED'
    })
  }
  return { client, name }
}
