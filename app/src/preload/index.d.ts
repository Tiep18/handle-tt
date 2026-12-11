import type { ImportApi } from '../shared/importTypes'

declare global {
  interface Window {
    api: ImportApi
  }
}
