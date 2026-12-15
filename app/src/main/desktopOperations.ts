const loginArgument = '--reel-login-launch'

export function loginLaunchOptions(
  platform: NodeJS.Platform,
  packaged: boolean,
  path: string
): { path: string; args: string[] } | null {
  return platform === 'win32' && packaged ? { path, args: [loginArgument] } : null
}

export function shouldOpenWorkspace(args: string[], keepInTray: boolean): boolean {
  return !args.includes(loginArgument) || !keepInTray
}
