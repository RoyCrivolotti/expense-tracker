/** One name a captured payment could go under. Picking it fills the description, and the category when it has one. */
export interface SeedNameOption {
  description: string
  /** The category last saved with the name, or null when it has none in use. */
  categoryId: number | null
  /** What the button says beside the name: its category, or "Monthly, due 14 Nov" for a monthly series. */
  detail: string
}

/** The names the form offers, most relevant first, and how many more there are than it shows. */
export interface SeedNames {
  options: SeedNameOption[]
  more: number
}
