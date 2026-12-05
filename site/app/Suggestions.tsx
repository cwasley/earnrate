// Names matching what's typed, as taps under the box. Don't swap these back
// for a datalist: with every store in one, iPhone Safari's suggestion menu
// froze typing for half a minute or more.
export function Suggestions({
  names,
  onPick,
}: {
  names: readonly string[]
  onPick: (name: string) => void
}) {
  return (
    <div class="chips" role="list" aria-label="Suggestions">
      {names.map((name) => (
        <button
          type="button"
          role="listitem"
          class="chip"
          key={name}
          onClick={() => onPick(name)}
        >
          {name}
        </button>
      ))}
    </div>
  )
}
