import { useEffect, useEffectEvent, useRef } from 'react'
import { useActiveTooltipLabel, usePlotArea, useXAxisScale, useYAxisScale } from 'recharts'

type Datum = { label: string; values: (number | null)[] }
type Props = { rows: Datum[]; bars: boolean; jump: (index: number) => void }

// A click can arrive before Recharts publishes the hovered label, particularly
// on touch screens. Hit-test the actual scale, independent of tooltip timing.
export function ChartActivation({ rows, bars, jump }: Props) {
  const marker = useRef<SVGGElement>(null)
  const area = usePlotArea()
  const scaleX = useXAxisScale(),
    scaleY = useYAxisScale()
  const active = useActiveTooltipLabel()
  const onClick = useEffectEvent((event: MouseEvent) => {
    if (!area || !scaleX || !scaleY || event.defaultPrevented || event.button !== 0) return
    const matrix = marker.current?.getScreenCTM()
    if (!matrix) return
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
    const { x, y, width, height } = area
    if (point.x < x - 4 || point.y < y - 4 || point.x > x + width + 4 || point.y > y + height + 4)
      return
    let best = Infinity,
      index = -1
    rows.forEach((row, i) => {
      const pos = scaleX(row.label, { position: 'middle' })
      if (pos == null) return
      const distance = Math.abs(pos - point.x)
      if (distance < best) {
        best = distance
        index = i
      }
    })
    if (index < 0) return
    const zero = scaleY(0) ?? y + height
    const contact = rows[index].values.some((value) => {
      if (value == null) return false
      const py = scaleY(value)
      if (py == null) return false
      if (bars && point.y >= Math.min(zero, py) - 5 && point.y <= Math.max(zero, py) + 5)
        return true
      return Math.abs(point.y - py) <= 18
    })
    if (
      contact ||
      (event.target instanceof Element &&
        event.target.matches(
          '.recharts-line-curve,.recharts-area-curve,.recharts-rectangle,.recharts-dot',
        ))
    )
      jump(index)
  })
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.repeat || event.defaultPrevented) return
    const index = rows.findIndex((r) => r.label === active)
    if (index >= 0) {
      event.preventDefault()
      jump(index)
    }
  })
  useEffect(() => {
    const svg = marker.current?.ownerSVGElement
    if (!svg) return
    function click(e: MouseEvent) {
      onClick(e)
    }
    function key(e: KeyboardEvent) {
      onKey(e)
    }
    svg.addEventListener('click', click)
    svg.addEventListener('keydown', key)
    return () => {
      svg.removeEventListener('click', click)
      svg.removeEventListener('keydown', key)
    }
  }, [])
  return <g ref={marker} aria-hidden="true" pointerEvents="none" />
}
