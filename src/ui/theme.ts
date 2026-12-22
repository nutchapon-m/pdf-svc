import type { Theme } from '../api'

const VARIABLES: Record<Exclude<keyof Theme, 'css' | 'colorScheme'>, string> = {
  primary: '--primary',
  onPrimary: '--on-primary',
  text: '--ink',
  mutedText: '--muted',
  border: '--line',
  surface: '--bar',
  background: '--desk',
  danger: '--danger',
  radius: '--radius',
  fontFamily: '--font',
}

/** Returns a function that replaces the current theme; what it leaves out goes back to default. */
export function themeSetter(shadow: ShadowRoot, mount: HTMLElement): (theme: Theme) => void {
  // Constructed, like the main sheet, so that a strict host CSP doesn't block it.
  const custom = new CSSStyleSheet()
  shadow.adoptedStyleSheets = [...shadow.adoptedStyleSheets, custom]
  let current = ''
  return (theme) => {
    for (const [key, variable] of Object.entries(VARIABLES)) {
      const value = theme[key as keyof typeof VARIABLES]
      if (value) mount.style.setProperty(variable, value)
      else mount.style.removeProperty(variable)
    }
    mount.style.colorScheme = theme.colorScheme ?? ''
    const css = theme.css ?? ''
    if (css !== current) custom.replaceSync(css)
    current = css
  }
}
