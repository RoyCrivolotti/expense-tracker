import { useRef } from 'react'
import { useStripPadding } from '../hooks/useStripPadding'
import { SegmentedControl, type SegmentedControlProps } from './SegmentedControl'

/**
 * The options in one line that scrolls sideways where they do not fit, sized so that they do fit where that is a matter
 * of a few pixels, and so that it is plain there is more where they do not. A file of its own because no screen the app
 * opens on has one: what measures it stays out of the start-up code.
 */
export function SegmentedStrip<T extends string>(
  props: Omit<SegmentedControlProps<T>, 'layout' | 'size' | 'groupRef'>,
) {
  const group = useRef<HTMLDivElement>(null)
  useStripPadding(group, props.options.map((option) => option.label).join('\n'))
  return <SegmentedControl {...props} layout="scroll" groupRef={group} />
}
