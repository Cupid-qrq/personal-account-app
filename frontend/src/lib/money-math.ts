// Read a short arithmetic expression as decimal fractions. Round only the final
// result to cents, so a split such as 100 ÷ 3 × 3 does not lose a cent.
export function evaluateAmount(source: string): string {
  const input = source.trim().replaceAll('×', '*').replaceAll('÷', '/').replaceAll('−', '-')
  if (!input || input.length > 96) throw new Error('请输入不超过 96 个字符的算式。')
  const parts = input.split(/([+*/-])/).map((part) => part.trim())
  let total = 0n,
    base = 1n,
    term = 0n,
    scale = 1n
  for (let i = 0; i < parts.length; i += 2) {
    const value = parts[i]
    if (!/^(?:\d{1,9}(?:\.\d{1,2})?|\.\d{1,2})$/.test(value))
      throw new Error('请补全算式，每个数字最多两位小数。')
    const [whole, decimal = ''] = value.split('.')
    const n = BigInt(whole + decimal.padEnd(2, '0'))
    const op = parts[i - 1] || '+'
    if (op === '*') {
      term *= n
      scale *= 100n
    } else if (op === '/') {
      if (n === 0n) throw new Error('除数不能为零。')
      term *= 100n
      scale *= n
    } else {
      total = total * scale + term * base
      base *= scale
      term = op === '-' ? -n : n
      scale = 100n
    }
  }
  const numerator = (total * scale + term * base) * 100n,
    denominator = base * scale
  const cents = (numerator + denominator / 2n) / denominator
  if (cents <= 0n || cents > 1000000000n) throw new Error('结果须在 0.01 至 1000 万元之间。')
  return String(cents / 100n) + '.' + String(cents % 100n).padStart(2, '0')
}
