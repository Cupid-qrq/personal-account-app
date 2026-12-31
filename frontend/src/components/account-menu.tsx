import { useState, useRef, useEffect, type FormEvent } from 'react'
import { ChevronDown, LogIn, LogOut, KeyRound, Heart, ShieldCheck, Eye, EyeOff } from 'lucide-react'
import { toast } from 'sonner'
import { useIdentity } from '@/lib/auth'
import { Button } from './ui/button'
import { Input } from './ui/input'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'

export function AccountMenu({ compact = false }: { compact?: boolean }) {
  const { identity, isAdmin, ready, logout } = useIdentity()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const caption = isAdmin ? '管理员' : '默认身份 · 家人'
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            className={compact ? 'account-trigger compact' : 'account-trigger sidebar-account'}
            aria-label={`${compact ? '右上角' : '左下角'}账号：${identity.name}，${caption}`}
            disabled={!ready || busy}
          >
            <span className={`account-avatar ${isAdmin ? 'admin' : ''}`}>
              {isAdmin ? 'C' : <Heart size={16} />}
            </span>
            <span className="account-copy">
              <strong>{identity.name}</strong>
              {!compact && <small>{caption}</small>}
            </span>
            <ChevronDown size={14} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          className="account-dropdown"
          align={compact ? 'end' : 'start'}
          side={compact ? 'bottom' : 'top'}
        >
          <DropdownMenuLabel>
            <strong>{identity.name}</strong>
            <span>{isAdmin ? '管理家庭账本' : '家人身份 · 只读浏览'}</span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setOpen(true)}>
            {isAdmin ? <KeyRound size={16} /> : <LogIn size={16} />}
            {isAdmin ? '修改管理员密码' : '登录 Cupid'}
          </DropdownMenuItem>
          {isAdmin && (
            <DropdownMenuItem
              disabled={busy}
              onSelect={async () => {
                setBusy(true)
                try {
                  await logout()
                  toast.success('已切换为家人身份')
                } catch (e) {
                  toast.error((e as Error).message)
                } finally {
                  setBusy(false)
                }
              }}
            >
              <LogOut size={16} />
              切换为家人身份
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {open && <AccountDialog onClose={() => setOpen(false)} />}
    </>
  )
}

export function AdminSessionNotice() {
  const { isAdmin } = useIdentity()
  const [open, setOpen] = useState(false)
  if (isAdmin) return null
  return (
    <div className="session-notice" role="status">
      <p>管理员登录已失效。草稿已保留，重新登录后可继续保存。</p>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        重新登录 Cupid
      </Button>
      {open && <AccountDialog onClose={() => setOpen(false)} />}
    </div>
  )
}

function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  minLength = 6,
  disabled = false,
}: {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  autoComplete: string
  minLength?: number
  disabled?: boolean
}) {
  const [visible, setVisible] = useState(false)
  return (
    <div className="account-field">
      <label htmlFor={id}>{label}</label>
      <div className="password-field">
        <Input
          id={id}
          name={id}
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          required
          minLength={minLength}
          maxLength={128}
          autoComplete={autoComplete}
          disabled={disabled}
        />
        <button
          type="button"
          aria-label={`${visible ? '隐藏' : '显示'}${label}`}
          aria-pressed={visible}
          onClick={() => setVisible((v) => !v)}
        >
          {visible ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
      </div>
    </div>
  )
}

export function AccountDialog({
  onClose,
  onAuthenticated = onClose,
}: {
  onClose: () => void
  onAuthenticated?: () => void
}) {
  const { identity, isAdmin, authenticate, error: loadError } = useIdentity()
  const [password, setPassword] = useState(''),
    [confirm, setConfirm] = useState(''),
    [current, setCurrent] = useState('')
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const errorRef = useRef<HTMLParagraphElement>(null)
  const setup = identity.needs_setup && !isAdmin
  const creating = setup || isAdmin
  useEffect(() => {
    if (error) errorRef.current?.focus()
  }, [error])
  async function submit(event: FormEvent) {
    event.preventDefault()
    event.stopPropagation()
    setError('')
    if (creating && password !== confirm) {
      setError('两次输入的密码不一致。')
      return
    }
    setBusy(true)
    try {
      await authenticate(isAdmin ? 'password' : setup ? 'setup' : 'login', {
        username: 'Cupid',
        password,
        ...(isAdmin ? { current_password: current } : {}),
      })
      toast.success(isAdmin ? '密码已更新' : '已登录 Cupid')
      onAuthenticated()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) onClose()
      }}
    >
      <DialogContent className="account-dialog" showCloseButton={!busy}>
        <DialogHeader>
          <span className="account-symbol">
            <ShieldCheck size={24} />
          </span>
          <DialogTitle>
            {isAdmin ? '修改管理员密码' : setup ? '设置 Cupid 管理员' : '登录 Cupid'}
          </DialogTitle>
          <DialogDescription>
            {isAdmin
              ? '更新后，其他已登录的窗口需要重新登录。'
              : setup
                ? '首次使用，为你的管理员账号设置密码。家人可以直接浏览账本。'
                : '登录后可导入、编辑账单和管理家庭账本。'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} aria-busy={busy} className="account-form">
          <div className="account-field">
            <label htmlFor="account-name">管理员账号</label>
            <Input id="account-name" value="Cupid" readOnly autoComplete="username" />
          </div>
          {isAdmin && (
            <PasswordField
              id="current-password"
              label="当前密码"
              value={current}
              onChange={setCurrent}
              autoComplete="current-password"
              minLength={1}
              disabled={busy}
            />
          )}
          <PasswordField
            id="account-password"
            label={creating ? '新密码' : '密码'}
            value={password}
            onChange={setPassword}
            autoComplete={creating ? 'new-password' : 'current-password'}
            minLength={creating ? 6 : 1}
            disabled={busy}
          />
          {creating && (
            <>
              <PasswordField
                id="confirm-password"
                label="确认密码"
                value={confirm}
                onChange={setConfirm}
                autoComplete="new-password"
                disabled={busy}
              />
              <p className="quiet-note">使用 6–128 位密码，仅保存在这台电脑的账号配置中。</p>
            </>
          )}
          {(error || loadError) && (
            <p ref={errorRef} tabIndex={-1} className="form-error" role="alert">
              {error || loadError?.message}
            </p>
          )}
          <div className="account-actions">
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
              {isAdmin ? '取消' : '继续以家人身份浏览'}
            </Button>
            <Button type="submit" disabled={busy || !!loadError}>
              {busy ? '请稍候…' : isAdmin ? '保存新密码' : setup ? '设置并登录' : '登录'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
