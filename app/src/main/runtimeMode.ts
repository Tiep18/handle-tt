export function shouldQuitWhenAllWindowsClosed(
  platform: NodeJS.Platform,
  metaSpike: boolean
): boolean {
  return platform !== 'darwin' && !metaSpike
}
