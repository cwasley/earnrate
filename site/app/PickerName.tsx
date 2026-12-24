import { nameSays, pickerName } from '../../src/engine/text.ts'

// A card's or bank's name where cards are picked: "BofA Travel Rewards" to
// see, "Bank of America Travel Rewards" to a screen reader.
export function PickerName({ name }: { name: string }) {
  const short = pickerName(name)
  return short === name ? (
    <>{name}</>
  ) : (
    <>
      <span aria-hidden="true">{short}</span>
      <span class="visually-hidden">{name}</span>
    </>
  )
}

// " · Amazon" after a card's name in a search. A label the name already says
// is left to screen readers.
export function PickerLabel({ name, label }: { name: string; label: string }) {
  return nameSays(name, label) ? (
    <span class="visually-hidden"> · {label}</span>
  ) : (
    <span class="muted">
      {' '}
      · <PickerName name={label} />
    </span>
  )
}
