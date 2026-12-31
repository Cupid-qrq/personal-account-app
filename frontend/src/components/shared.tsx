import {
  Utensils,
  ShoppingBag,
  Shapes,
  BookOpen,
  ArrowDownLeft,
  AlertCircle,
  Inbox,
  Loader2,
  Coffee,
  Bike,
  TrainFront,
  Bus,
  GraduationCap,
  Dumbbell,
  PartyPopper,
  Gift,
  Stethoscope,
  ShoppingCart,
  CupSoda,
  WalletCards,
  BriefcaseBusiness,
  ShowerHead,
  Smartphone,
  Sandwich,
  Soup,
  Gamepad2,
  type LucideIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { categoryColor } from '@/lib/format'
const iconByName: Record<string, LucideIcon> = {
  咖啡: Coffee,
  外卖: Bike,
  交通: TrainFront,
  通勤: Bus,
  学习: GraduationCap,
  运动: Dumbbell,
  聚餐: PartyPopper,
  红包: Gift,
  医疗: Stethoscope,
  日用品: ShoppingCart,
  饮品: CupSoda,
  生活费: WalletCards,
  工资: BriefcaseBusiness,
  洗澡: ShowerHead,
  话费网费: Smartphone,
  零食: Sandwich,
  校园卡: Soup,
  娱乐: Gamepad2,
}
export function CategoryIcon({
  name,
  income = false,
  subcategory,
}: {
  name: string
  income?: boolean
  subcategory?: string
}) {
  const symbol = income ? name : subcategory || ''
  const Icon = Object.hasOwn(iconByName, symbol)
    ? iconByName[symbol]
    : income
      ? ArrowDownLeft
      : name === '餐饮'
        ? Utensils
        : name === '购物'
          ? ShoppingBag
          : name === '日常'
            ? BookOpen
            : Shapes
  return (
    <span
      className="category-icon"
      style={{
        color: income
          ? 'var(--green)'
          : name === '餐饮'
            ? '#916222'
            : name === '日常'
              ? 'var(--primary)'
              : name === '购物'
                ? '#426858'
                : '#555e69',
        backgroundColor: `${categoryColor(name)}26`,
      }}
    >
      <Icon aria-hidden="true" size={17} />
    </span>
  )
}
export function Choice({
  value,
  onChange,
  label,
  items,
  id,
  disabled,
}: {
  value: string
  onChange: (v: string) => void
  label: string
  items: { value: string; label: string }[]
  id?: string
  disabled?: boolean
}) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id={id} aria-label={label}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
export function Loading() {
  return (
    <div className="loading-state" role="status">
      <Loader2 className="animate-spin" size={20} />
      正在整理账本…
      <div className="skeleton-line" />
      <div className="skeleton-line short" />
    </div>
  )
}
export function ErrorState({ error, retry }: { error: Error; retry: () => void }) {
  return (
    <div className="empty-state" role="alert">
      <AlertCircle size={28} />
      <h2>暂时无法读取账本</h2>
      <p>{error.message}</p>
      <Button variant="outline" onClick={retry}>
        重新加载
      </Button>
    </div>
  )
}
export function Empty({
  title,
  body,
  action,
}: {
  title: string
  body: string
  action?: React.ReactNode
}) {
  return (
    <div className="empty-state">
      <Inbox size={28} />
      <h2>{title}</h2>
      <p>{body}</p>
      {action}
    </div>
  )
}
