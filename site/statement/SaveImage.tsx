import { useEffect, useRef, useState } from 'preact/hooks'
import { prefersDark, pngNow, savePicture } from '../app/picture.ts'
import {
  drawPicture,
  drawYearPicture,
  FILE_NAME,
  SIZE,
  YEAR_FILE_NAME,
  YEAR_HEIGHT,
  YEAR_WIDTH,
  type DrawOptions,
} from './picture.ts'
import type { PictureText } from './picture-text.ts'
import type { YearPictureText } from './year-picture-text.ts'

// The preview's pixels: three times its 44px-wide box, for sharp phone
// screens.
const THUMB = 132

function useDark() {
  const [dark, setDark] = useState(prefersDark)
  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: dark)')
    const change = () => setDark(query.matches)
    query.addEventListener('change', change)
    return () => query.removeEventListener('change', change)
  }, [])
  return dark
}

type Draw = (dark: boolean, options?: DrawOptions) => HTMLCanvasElement | null

function SaveButton({
  draw,
  drawn,
  width,
  height,
  fileName,
  label,
}: {
  draw: Draw
  drawn: string // changes when the picture does
  width: number
  height: number
  fileName: string
  label: string
}) {
  const thumb = useRef<HTMLCanvasElement>(null)
  const dark = useDark()
  const tall = height > width
  useEffect(() => {
    if (thumb.current)
      draw(dark, { scale: THUMB / width, canvas: thumb.current })
  }, [drawn, dark])
  return (
    <div class="row-buttons save-row">
      <button
        type="button"
        class="save-image"
        onClick={() => {
          // Drawn and encoded within the tap: Safari opens the share sheet
          // only while the tap is fresh.
          const canvas = draw(prefersDark())
          if (canvas)
            void savePicture(pngNow(canvas), fileName, { share: true })
        }}
      >
        <canvas
          ref={thumb}
          class={tall ? 'thumb tall' : 'thumb'}
          width={THUMB}
          height={Math.round((THUMB * height) / width)}
          aria-hidden="true"
        />
        {label}
      </button>
    </div>
  )
}

export function SaveImage({ text }: { text: PictureText }) {
  return (
    <SaveButton
      draw={(dark, options) => drawPicture(text, dark, options)}
      drawn={JSON.stringify(text)}
      width={SIZE}
      height={SIZE}
      fileName={FILE_NAME}
      label="Save as image"
    />
  )
}

export function SaveYearImage({ text }: { text: YearPictureText }) {
  return (
    <SaveButton
      draw={(dark, options) => drawYearPicture(text, dark, options)}
      drawn={JSON.stringify(text)}
      width={YEAR_WIDTH}
      height={YEAR_HEIGHT}
      fileName={YEAR_FILE_NAME}
      label="Save my year as an image"
    />
  )
}
