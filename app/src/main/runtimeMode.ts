export function shouldQuitWhenAllWindowsClosed(
  platform: NodeJS.Platform,
  metaSpike: boolean
): boolean {
  return platform !== 'darwin' && !metaSpike
}

export function shouldHideWorkspace(trayActive: boolean, quitting: boolean): boolean {
  return trayActive && !quitting
}
