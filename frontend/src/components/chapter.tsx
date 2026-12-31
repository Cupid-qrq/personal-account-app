import { useRef, useState } from 'react'
import {
  ArrowRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Expand,
  FileUp,
  PenLine,
} from 'lucide-react'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogTrigger } from './ui/dialog'
import { usePointerSpring } from './pointer-motion'
import { money, monthsCN } from '@/lib/format'
import type { Summary } from '@/lib/types'

const prints = [
  {
    file: 'spring',
    season: '春',
    title: '春桥初燕',
    months: [3, 4, 5],
    alt: '春日的石桥、花枝和飞燕',
  },
  {
    file: 'summer',
    season: '夏',
    title: '灯塔与帆',
    months: [6, 7, 8],
    alt: '海岸的灯塔和远处的帆船',
  },
  {
    file: 'autumn',
    season: '秋',
    title: '山间列车',
    months: [9, 10, 11],
    alt: '列车穿过秋日山谷的高架桥',
  },
  {
    file: 'winter',
    season: '冬',
    title: '冬湖松舍',
    months: [1, 2, 12],
    alt: '雪山、湖面与林间的木屋',
  },
  { file: 'annual', season: '年', title: '山河手记', months: [], alt: '山水之间摊开的手帐和钢笔' },
]
type Props = { data: Summary; annual: boolean; open: (month: string, annual: boolean) => void }

export function FirstPage({ create, importFile }: { create: () => void; importFile: () => void }) {
  const surface = useRef<HTMLDivElement>(null)
  const art = useRef<HTMLImageElement>(null)
  usePointerSpring(surface, art)
  return (
    <section className="first-page">
      <div className="landscape" ref={surface} aria-hidden="true">
        <span className="etching-in">
          <img
            ref={art}
            src="/assets/editions/annual.webp"
            width="2172"
            height="724"
            alt=""
            fetchPriority="high"
            draggable={false}
          />
        </span>
      </div>
      <h1 tabIndex={-1} id="page-title">
        从第一笔账单开始
      </h1>
      <p>
        <span>手动记录一笔收支，</span>
        <span>或导入钱迹导出的 CSV、Excel 文件。</span>
      </p>
      <div className="first-actions">
        <Button size="lg" onClick={create}>
          <PenLine />
          记第一笔
        </Button>
        <Button size="lg" variant="outline" onClick={importFile}>
          <FileUp />
          导入账单
        </Button>
      </div>
    </section>
  )
}

export function Landscape({ data, annual, open }: Props) {
  const surface = useRef<HTMLButtonElement>(null)
  const art = useRef<HTMLImageElement>(null)
  const month = data.month!
  const current = annual ? 4 : prints.findIndex((p) => p.months.includes(Number(month.slice(-2))))
  const print = prints[current]
  usePointerSpring(surface, art, print.file)
  const [visible, setVisible] = useState(false)
  return (
    <Dialog open={visible} onOpenChange={setVisible}>
      <DialogTrigger asChild>
        <button
          type="button"
          className="landscape"
          ref={surface}
          aria-label={'翻阅四季画册，' + print.title}
          aria-haspopup="dialog"
        >
          <span key={print.file} className="etching-in">
            <img
              ref={art}
              src={'/assets/editions/' + print.file + '.webp'}
              width="2172"
              height="724"
              alt=""
              fetchPriority="high"
              draggable={false}
            />
          </span>
          <span className="art-open">
            <Expand size={14} />
            <span>翻阅四季</span>
          </span>
        </button>
      </DialogTrigger>
      <DialogContent className="season-dialog">
        <ArtIndex
          data={data}
          initial={current}
          open={(m, year) => {
            setVisible(false)
            open(m, year)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}

function ArtIndex({
  data,
  initial,
  open,
}: {
  data: Summary
  initial: number
  open: Props['open']
}) {
  const [index, setIndex] = useState(initial)
  const years = Array.from(new Set(data.months.map((m) => m.slice(0, 4))))
  const [year, setYear] = useState(data.month!.slice(0, 4))
  const yearIndex = years.indexOf(year)
  const item = prints[index]
  const annual = index === 4
  const entries = data.trend.filter(
    (row) =>
      row.month.startsWith(year + '-') &&
      (annual || item.months.includes(Number(row.month.slice(-2)))),
  )
  const step = (n: number) => setIndex((i) => (i + n + prints.length) % prints.length)
  const start = useRef<{ x: number; y: number } | null>(null)
  return (
    <div
      className="print-view"
      onKeyDown={(event) => {
        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
          event.preventDefault()
          step(event.key === 'ArrowRight' ? 1 : -1)
        }
      }}
    >
      <header>
        <DialogTitle>四季画册</DialogTitle>
        <DialogDescription className="sr-only">切换画稿，选择月份查看账本。</DialogDescription>
        <div className="print-years">
          <button
            aria-label="画册上一年"
            disabled={yearIndex <= 0}
            onClick={() => setYear(years[yearIndex - 1])}
          >
            <ChevronLeft size={15} />
          </button>
          <span>{year} 年</span>
          <button
            aria-label="画册下一年"
            disabled={yearIndex >= years.length - 1}
            onClick={() => setYear(years[yearIndex + 1])}
          >
            <ChevronRight size={15} />
          </button>
        </div>
      </header>
      <figure
        className="print-plate"
        onTouchStart={(e) => {
          const t = e.touches[0]
          start.current = e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null
        }}
        onTouchEnd={(e) => {
          if (!start.current) return
          const t = e.changedTouches[0]
          const dx = t.clientX - start.current.x
          if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(t.clientY - start.current.y) * 1.5)
            step(dx < 0 ? 1 : -1)
          start.current = null
        }}
      >
        <img
          key={item.file}
          src={'/assets/editions/' + item.file + '.webp'}
          alt={item.alt}
          draggable={false}
        />
        <figcaption>
          <button aria-label="上一幅" onClick={() => step(-1)}>
            <ChevronLeft size={18} />
          </button>
          <strong aria-live="polite">{item.title}</strong>
          <button aria-label="下一幅" onClick={() => step(1)}>
            <ChevronRight size={18} />
          </button>
        </figcaption>
      </figure>
      <nav className="print-index" aria-label="四季插画">
        {prints.map((p, i) => (
          <button
            key={p.file}
            aria-label={p.title}
            aria-pressed={i === index}
            onClick={() => setIndex(i)}
          >
            <img src={'/assets/editions/' + p.file + '.webp'} alt="" draggable={false} />
            <span>{p.season}</span>
          </button>
        ))}
      </nav>
      <div className="print-months" key={item.file}>
        {annual ? (
          <button onClick={() => open(entries.at(-1)!.month, true)}>
            <CalendarDays size={17} />
            {year} 年度回顾<small>{entries.length} 个月有记录</small>
            <ArrowRight size={16} />
          </button>
        ) : (
          item.months.map((m) => {
            const row = entries.find((e) => Number(e.month.slice(-2)) === m)
            return (
              <button key={m} disabled={!row} onClick={() => row && open(row.month, false)}>
                <b>{monthsCN[m - 1]}月</b>
                <small>
                  {row ? (
                    <>
                      <span>支出 </span>
                      <span>{money(row.expense)}</span>
                    </>
                  ) : (
                    '暂无记录'
                  )}
                </small>
                {row && <ArrowRight size={14} />}
              </button>
            )
          })
        )}
      </div>
    </div>
  )
}
