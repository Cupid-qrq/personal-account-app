import { useState } from 'react'
import { Delete, CornerDownLeft } from 'lucide-react'
import { evaluateAmount } from '@/lib/money-math'
import { money } from '@/lib/format'
import { Button } from './ui/button'
import { Input } from './ui/input'

export function Calculator({
  initial,
  apply,
  close,
}: {
  initial: string
  apply: (amount: string) => void
  close: () => void
}) {
  const [source, setSource] = useState(initial)
  const [invalid, setInvalid] = useState(false)
  let result = '',
    error = ''
  try {
    result = evaluateAmount(source)
  } catch (err) {
    error = (err as Error).message
  }
  function commit() {
    if (result) apply(result)
    else setInvalid(true)
  }
  function update(value: string) {
    setSource(value.slice(0, 96))
    setInvalid(false)
  }
  return (
    <div className="bill-calc" role="group" aria-label="金额计算器">
      <Input
        aria-label="金额算式"
        inputMode="text"
        autoComplete="off"
        value={source}
        placeholder="例如 18.5 + 6 × 2"
        maxLength={96}
        onChange={(e) => update(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            commit()
          }
        }}
      />
      <div className="calc-answer" aria-live="polite">
        {result ? (
          <>
            合计 <b>{money(Number(result))}</b>
          </>
        ) : invalid ? (
          <span role="alert">{error}</span>
        ) : (
          <span>先乘除后加减，结果舍入到分</span>
        )}
      </div>
      <div className="calc-pad">
        {['7', '8', '9', '÷', '4', '5', '6', '×', '1', '2', '3', '−', '.', '0', '退格', '+'].map(
          (key) => (
            <button
              type="button"
              key={key}
              aria-label={key}
              onClick={() => update(key === '退格' ? source.slice(0, -1) : source + key)}
            >
              {key === '退格' ? <Delete size={17} /> : key}
            </button>
          ),
        )}
      </div>
      <div className="calc-actions">
        <Button variant="ghost" type="button" onClick={() => update('')}>
          清空
        </Button>
        <Button variant="ghost" type="button" onClick={close}>
          取消
        </Button>
        <Button type="button" onClick={commit}>
          <CornerDownLeft size={15} />
          使用结果
        </Button>
      </div>
    </div>
  )
}
