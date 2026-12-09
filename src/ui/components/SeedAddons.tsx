import { Suspense, lazy } from 'react'
import type { TransactionSeed } from '../actions'
import type { ExpenseModel } from '../useExpenseData'
import { ChunkBoundary } from './ChunkBoundary'
import { SeedNotice } from './SeedNotice'
import type { FormFields, Setter } from './transactionFormState'

// The question about a card is only for captured payments, so it is not part of the form's own code.
const CardQuestion = lazy(() => import('../capture/CardQuestion'))
const SameBlock = lazy(() => import('../capture/SameBlock'))
const SeriesChoice = lazy(() => import('../capture/SeriesChoice'))
const NameChoice = lazy(() => import('../capture/NameChoice'))
const SeedIntro = lazy(() => import('../capture/SeedIntro'))
const SeedNotes = lazy(() => import('../capture/SeedIntro').then((m) => ({ default: m.SeedNotes })))
const CardBillBlock = lazy(() => import('../capture/CardBillBlock'))
const MuteWording = lazy(() => import('../capture/MuteWording'))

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
        <ChunkBoundary fallback={null}>
          <Suspense fallback={null}>
            <SeriesChoice options={seed.seriesChoice} />
          </Suspense>
        </ChunkBoundary>
      )}
      {seed?.card && (
        <ChunkBoundary fallback={null}>
          <Suspense fallback={null}>
            <CardQuestion card={seed.card} accounts={model.dataset.accounts} onPick={(id) => set('accountId', id)} />
          </Suspense>
        </ChunkBoundary>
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
    <ChunkBoundary fallback={null}>
      <Suspense fallback={null}>
        <NameChoice
          names={seed.names}
          onPick={(option) => {
            set('description', option.description)
            if (option.categoryId !== null) set('categoryId', option.categoryId)
          }}
        />
      </Suspense>
    </ChunkBoundary>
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
    <ChunkBoundary fallback={null}>
      <Suspense fallback={null}>
        <MuteWording mute={mute} onLeave={onLeave} />
      </Suspense>
    </ChunkBoundary>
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
        <ChunkBoundary fallback={null}>
          <Suspense fallback={null}>
            <SeedIntro intro={seed.intro} />
          </Suspense>
        </ChunkBoundary>
      )}
      {seed?.cardBill && onLeave && (
        <ChunkBoundary fallback={null}>
          <Suspense fallback={null}>
            <CardBillBlock bill={seed.cardBill} onLeave={onLeave} />
          </Suspense>
        </ChunkBoundary>
      )}
      {seed?.same && onLeave && (
        <ChunkBoundary fallback={null}>
          <Suspense fallback={null}>
            <SameBlock same={seed.same} form={form} set={set} onLeave={onLeave} />
          </Suspense>
        </ChunkBoundary>
      )}
      {seed?.intro && seed.intro.notes.length > 0 && (
        <ChunkBoundary fallback={null}>
          <Suspense fallback={null}>
            <SeedNotes intro={seed.intro} />
          </Suspense>
        </ChunkBoundary>
      )}
    </>
  )
}
