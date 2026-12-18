import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import { Platform } from 'react-native'
import { createNonSecureContextUuid } from '../../../../src/shared/identifiers/non-secure-context-uuid'
import { OrcaSecretKeys } from '../../../modules/orca-secret-keys/src'
import { BottomDrawer } from '../../components/bottom-drawer/BottomDrawer'
import { TextField } from '../../components/composer-input/TextField'
import { MobileSwitch } from '../../components/controls/MobileSwitch'
import { ListGroup, ListRow, SectionHeader } from '../../components/list/ListGroup'
import { SheetHeader } from '../../components/nav-bar/SheetHeader'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import {
  readStoredCustomKeys,
  updateStoredCustomKeys,
  type CustomKey
} from '../../terminal/key-input/terminal-custom-keys'
import { deleteSecretKey } from '../../terminal/key-input/terminal-secret-keys'

export type SecretKeyEdit = {
  key: CustomKey | undefined
  current: () => boolean
}

export function useNativeSecretKeyEditor(
  sessionId: string | null,
  pathname: string,
  overlay: boolean
) {
  const [edit, setEdit] = useState<SecretKeyEdit | null>(null)
  const active = useRef<SecretKeyEdit | null>(null)
  const close = useCallback(() => {
    active.current = null
    setEdit(null)
  }, [])
  useFocusEffect(useCallback(() => close, [close]))
  useLayoutEffect(() => close(), [close, pathname, sessionId])
  const open = (key: CustomKey | undefined, current: () => boolean) => {
    if (overlay || active.current) {
      return false
    }
    const request: SecretKeyEdit = { key, current: () => active.current === request && current() }
    active.current = request
    setEdit(request)
    return true
  }
  return { edit, open, close }
}

export function NativeSecretKeyEditor({
  edit,
  onClose
}: {
  edit: SecretKeyEdit
  onClose: () => void
}) {
  const t = useMobileTranslation()
  const [label, setLabel] = useState(edit.key?.label ?? '')
  const [value, setValue] = useState('')
  const [enter, setEnter] = useState(edit.key?.enter ?? true)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const busy = useRef(false)

  const save = async () => {
    if (busy.current || !edit.current() || !OrcaSecretKeys || Platform.OS !== 'android') {
      return
    }
    const name = label.trim()
    if (!name || !value) {
      return
    }
    busy.current = true
    setSaving(true)
    setFailed(false)
    const storageId = `custom-${createNonSecureContextUuid()}`
    try {
      await OrcaSecretKeys.storeSecret(
        storageId,
        value,
        t('components.customKeyModal.secretPrompt', 'Unlock “{{label}}”', { label: name })
      )
      await updateStoredCustomKeys((keys) => {
        const previous = edit.key
        if (
          !edit.current() ||
          (previous &&
            !keys.some(
              (key) =>
                key.id === previous.id && key.secret && key.secretStoreId === previous.secretStoreId
            ))
        ) {
          throw Object.assign(new Error('Secret key edit expired'), { code: 'ERR_AUTH_CANCELLED' })
        }
        const replacement: CustomKey = {
          id: previous?.id ?? storageId,
          label: name,
          bytes: '',
          enter,
          secret: true,
          secretStoreId: storageId
        }
        return previous
          ? keys.map((key) =>
              key.id === previous.id ? { ...replacement, visible: key.visible } : key
            )
          : [...keys, replacement]
      })
      if (edit.current()) {
        setValue('')
        onClose()
      }
      if (edit.key) {
        await deleteSecretKey(edit.key.secretStoreId ?? edit.key.id)
      }
    } catch (error) {
      // On an ambiguous write, keep the ciphertext until storage proves nothing references it.
      const stored = await readStoredCustomKeys().catch(() => null)
      const collision =
        error instanceof Error && 'code' in error && error.code === 'ERR_SECRET_EXISTS'
      if (!collision && stored && !stored.some((key) => key.secretStoreId === storageId)) {
        await deleteSecretKey(storageId)
      }
      if (
        edit.current() &&
        !(error instanceof Error && 'code' in error && error.code === 'ERR_AUTH_CANCELLED')
      ) {
        setFailed(true)
      }
    } finally {
      busy.current = false
      if (edit.current()) {
        setSaving(false)
      }
    }
  }

  return (
    <BottomDrawer visible onClose={onClose}>
      <SheetHeader
        title={t('components.customKeyModal.secret', 'Secret')}
        leading={{ label: t('common.cancel', 'Cancel'), onPress: onClose }}
        trailing={{
          label: t('common.save', 'Save'),
          onPress: () => void save(),
          disabled: saving || !label.trim() || !value
        }}
      />
      <SectionHeader title={t('components.customKeyModal.name', 'Name on the key')} first />
      <TextField
        value={label}
        onChangeText={setLabel}
        accessibilityLabel={t('components.customKeyModal.name', 'Name on the key')}
        autoCapitalize="none"
        autoCorrect={false}
        editable={!saving}
        maxLength={512}
      />
      <SectionHeader title={t('components.customKeyModal.secret', 'Secret')} />
      <TextField
        monospace
        secureTextEntry
        value={value}
        onChangeText={setValue}
        accessibilityLabel={t('components.customKeyModal.secret', 'Secret')}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        importantForAutofill="no"
        editable={!saving}
        maxLength={16384}
      />
      <ListGroup>
        <ListRow
          title={t('components.customKeyModal.pressEnter', 'Press Enter')}
          accessory={
            <MobileSwitch
              accessibilityLabel={t('components.customKeyModal.pressEnter', 'Press Enter')}
              value={enter}
              onValueChange={setEnter}
              disabled={saving}
            />
          }
        />
        {failed && (
          <ListRow
            title={t(
              'components.customKeyModal.secretEditFailed',
              'Could not save the secret key.'
            )}
          />
        )}
      </ListGroup>
    </BottomDrawer>
  )
}
