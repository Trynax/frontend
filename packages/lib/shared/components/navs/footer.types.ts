export type LinkSection = {
  title: string
  links: { href?: string; label: string; isExternal?: boolean }[]
}

export type FooterAttribution = {
  label: string
  name: string
  href: string
}
