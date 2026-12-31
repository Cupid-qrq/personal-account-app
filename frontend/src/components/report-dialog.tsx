import { useEffect, useState } from 'react'
import { Download, FileText, RotateCw } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from './ui/dialog'
import { Button } from './ui/button'
import { reportUrl } from '@/lib/report'
import type { Summary } from '@/lib/types'

export default function ReportDialog({
  data,
  annual = false,
  onClose,
}: {
  data: Summary
  annual?: boolean
  onClose: () => void
}) {
  const [image, setImage] = useState('')
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const month = annual ? data.month!.slice(0, 4) : data.month!
  const label = annual ? '年报' : '月报'
  useEffect(() => {
    const controller = new AbortController()
    let imageUrl = ''
    setImage('')
    setError('')
    async function preview() {
      try {
        const response = await fetch(reportUrl(month, 'png'), { signal: controller.signal })
        if (!response.ok) throw new Error(label + '生成失败，请重新读取。')
        const blob = await response.blob()
        if (controller.signal.aborted) return
        imageUrl = URL.createObjectURL(blob)
        setImage(imageUrl)
      } catch (err) {
        if (!controller.signal.aborted) setError((err as Error).message)
      }
    }
    preview()
    return () => {
      controller.abort()
      if (imageUrl) URL.revokeObjectURL(imageUrl)
    }
  }, [month, data.revision, attempt, label])
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="report-dialog">
        <DialogHeader>
          <DialogTitle>
            {month} · 收支{label}
          </DialogTitle>
          <DialogDescription>高清长图适合分享，A4 PDF 可打印、搜索和复制文字。</DialogDescription>
        </DialogHeader>
        {!image && !error && <p role="status">正在排版{label}…</p>}
        {error && (
          <div role="alert" className="form-error">
            {error}{' '}
            <Button variant="ghost" onClick={() => setAttempt(attempt + 1)}>
              <RotateCw size={15} /> 重试
            </Button>
          </div>
        )}
        {image && (
          <div
            className="report-preview"
            role="region"
            aria-label={label + '长图预览'}
            tabIndex={0}
          >
            <img
              src={image}
              alt={
                annual
                  ? month + ' 年度收支、月度趋势与分类明细'
                  : `${month} 月报，支出 ${data.metrics.expense} 元，收入 ${data.metrics.income} 元，结余 ${data.metrics.balance} 元。`
              }
            />
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" asChild>
            <a href={reportUrl(month, 'pdf')} download>
              <FileText size={15} /> 下载{label} PDF
            </a>
          </Button>
          {image && (
            <Button asChild>
              <a href={image} download={`Ledger-Atlas-${month}.png`}>
                <Download size={15} /> 下载{label}图片
              </a>
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
