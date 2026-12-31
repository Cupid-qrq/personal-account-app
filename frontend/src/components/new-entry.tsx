import { useRef, useState } from 'react'
import type { Summary, Transaction } from '@/lib/types'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from './ui/sheet'
import { TransactionEditor } from './transaction-editor'

export default function NewEntry({
  data,
  today,
  template,
  authRequired,
  onClose,
  onSaved,
}: {
  data: Summary
  today: string
  template?: Transaction
  authRequired: boolean
  onClose: () => void
  onSaved: (month: string) => void
}) {
  const closeRequest = useRef<(() => void) | null>(null)
  const [entry] = useState<Transaction>(() => ({
    type: '支出',
    category: '餐饮',
    subcategory: '未分类',
    book: '日常账本',
    amount: 0,
    note: '',
    ...template,
    id: '',
    date: today + ' ' + new Date().toTimeString().slice(0, 5),
    revision: data.revision,
  }))
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) {
          if (closeRequest.current) closeRequest.current()
          else onClose()
        }
      }}
    >
      <SheetContent className="detail-sheet is-editing add-sheet">
        <SheetHeader>
          <SheetTitle>{template ? '再记一笔' : '记一笔'}</SheetTitle>
          <SheetDescription>
            {template
              ? '已沿用原账单内容，时间更新为现在。请核对后保存。'
              : '按记账日期归入对应月份，保存后更新收支和预算。'}
          </SheetDescription>
        </SheetHeader>
        <TransactionEditor
          row={entry}
          creating
          recent={data.recent}
          authRequired={authRequired}
          closeRequest={closeRequest}
          onCancel={onClose}
          onSaved={onSaved}
        />
      </SheetContent>
    </Sheet>
  )
}
