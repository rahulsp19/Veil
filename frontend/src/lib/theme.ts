export const themes = ["Veil", "Light", "Dark", "System"] as const
export type Theme = (typeof themes)[number]
