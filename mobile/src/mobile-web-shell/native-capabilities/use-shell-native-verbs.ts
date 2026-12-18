import { useNativeDeviceVerbs } from '../../platform/use-native-device-verbs'
import { useNativeHostFileVerbs } from '../../platform/host-file-handoff/use-native-host-file-verbs'
import { useNativeImageActions } from '../../platform/image-actions/native-image-actions'
import { processDeviceStore } from '../../device-store/device-store'
import { serveDeviceStoreVerb } from './device-store-verb-server'
import { BRIDGE_STORE_VERB } from '../bridge/native-capabilities/bridge-store-verb'
import {
  isBridgeHostFileVerb,
  storageReadParamsSchema,
  type BridgeNativeVerb
} from '../bridge/native-capabilities/bridge-native-verbs'

export function useShellNativeVerbs(
  sessionId: string | null,
  hostId: string,
  grants: readonly string[],
  readWorkspaceKey: (key: string) => Promise<string | null>
) {
  const serveDeviceVerb = useNativeDeviceVerbs(
    sessionId,
    hostId,
    grants.includes('native.media.skipped')
  )
  const serveHostFile = useNativeHostFileVerbs(hostId, sessionId)
  const serveImageAction = useNativeImageActions(sessionId)
  return (verb: BridgeNativeVerb, params: unknown): Promise<unknown> =>
    verb === 'native.storage.read'
      ? readWorkspaceKey(storageReadParamsSchema.parse(params).key).then((value) => ({ value }))
      : isBridgeHostFileVerb(verb)
        ? serveHostFile(verb, params)
        : verb === 'native.image.act'
          ? serveImageAction(params)
          : verb === BRIDGE_STORE_VERB
            ? serveDeviceStoreVerb(processDeviceStore(), hostId, params)
            : serveDeviceVerb(verb, params)
}
