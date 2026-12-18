import type { ReactNode } from 'react'
import type { TransactionSeed } from '../actions'
import type { ExpenseModel } from '../useExpenseData'
import { ChunkBoundary } from './ChunkBoundary'
import { SeedNotice } from './SeedNotice'
import {
  cardBillBlock,
  cardQuestion,
  muteWording,
  nameChoice,
  sameBlock,
  seedIntro,
  seedNotes,
  seriesChoice,
} from './seedParts'
import type { FormFields, Setter } from './transactionFormState'

/** Says nothing: the parts are here before the form is (`useSeedParts`). */
function SeedPart({ children }: { children: ReactNode }) {
  return <ChunkBoundary fallback={() => null}>{children}</ChunkBoundary>
}

interface SeedAddonsProps {
  seed: TransactionSeed | undefined
  form: FormFields
  set: Setter
  model: ExpenseModel
  onDate: (date: string) => void
}

/**
 * What a captured payment adds under the form's date: the note about it, which of two monthly series it is, and the
 * question about its card.
 */
export function SeedAddons({ seed, form, set, model, onDate }: SeedAddonsProps) {
  return (
    <>
      {seed?.notice && <SeedNotice notice={seed.notice} date={form.date} onDate={onDate} />}
      {seed?.seriesChoice && (
        <SeedPart>
          <seriesChoice.Component options={seed.seriesChoice} />
        </SeedPart>
      )}
      {seed?.card && (
        <SeedPart>
          <cardQuestion.Component
            card={seed.card}
            accounts={model.dataset.accounts}
            onPick={(id) => set('accountId', id)}
          />
        </SeedPart>
      )}
    </>
  )
}

/**
 * Under the description of a captured payment: the names it could go under, when there are several. Picking one fills
 * the description, and the category when the name has one, and leaves every other field as it is.
 */
export function SeedNameChoice({ seed, set }: { seed: TransactionSeed | undefined; set: Setter }) {
  if (!seed?.names) return null
  return (
    <SeedPart>
      <nameChoice.Component
        names={seed.names}
        onPick={(option) => {
          set('description', option.description)
          if (option.categoryId !== null) set('categoryId', option.categoryId)
        }}
      />
    </SeedPart>
  )
}

/** What a captured payment's form ends with: "Never recommend…", where its notification has a wording to mute. */
export function SeedEnding({
  seed,
  onLeave,
}: {
  seed: TransactionSeed | undefined
  onLeave?: ((following: TransactionSeed | undefined) => void) | undefined
}) {
  const mute = seed?.queue?.mute
  if (!mute || !onLeave) return null
  return (
    <SeedPart>
      <muteWording.Component mute={mute} onLeave={onLeave} />
    </SeedPart>
  )
}

/**
 * What a captured payment's form opens with, above its fields: the bank's message and why the payment needs a look,
 * the card-bill block for a payment that may be a deferred card's bill, "Same payment?" while the list or a refused save
 * asks it, and the lines about a monthly payment or a foreign amount.
 */
export function SeedOpening({
  seed,
  form,
  set,
  onLeave,
}: {
  seed: TransactionSeed | undefined
  form: FormFields
  set: Setter
  onLeave?: ((following: TransactionSeed | undefined) => void) | undefined
}) {
  return (
    <>
      {seed?.intro && (
        <SeedPart>
          <seedIntro.Component intro={seed.intro} />
        </SeedPart>
      )}
      {seed?.cardBill && onLeave && (
        <SeedPart>
          <cardBillBlock.Component bill={seed.cardBill} onLeave={onLeave} />
        </SeedPart>
      )}
      {seed?.same && onLeave && (
        <SeedPart>
          <sameBlock.Component same={seed.same} form={form} set={set} onLeave={onLeave} />
        </SeedPart>
      )}
      {seed?.intro && seed.intro.notes.length > 0 && (
        <SeedPart>
          <seedNotes.Component intro={seed.intro} />
        </SeedPart>
      )}
    </>
  )
}
