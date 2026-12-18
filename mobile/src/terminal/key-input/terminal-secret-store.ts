export { OrcaSecretKeys } from '../../../modules/orca-secret-keys/src'
export const sendPageSecret: typeof import('./terminal-secret-store.web').sendPageSecret | null =
  null

export const requestSecretKeyEditor:
  | typeof import('./terminal-secret-store.web').requestSecretKeyEditor
  | null = null

export const removePageSecretKey:
  | typeof import('./terminal-secret-store.web').removePageSecretKey
  | null = null
