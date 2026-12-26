/** Shared friendly notice shown when the Uouo Work Office service cannot be reached. */
import { createPortal } from 'react-dom'
import css from './ServiceUnavailableOverlay.module.css'

const copy = {
  zh: {
    title: 'Uouo.work 办公模式暂时无法访问',
    description: '服务可能正在重启，或当前网络连接中断，请稍后重新访问',
    back: '返回',
    retry: '重新访问',
  },
  en: {
    title: 'Uouo.work Office is temporarily unavailable',
    description: 'The service may be restarting or your network may be offline. Please try again later.',
    back: 'Back',
    retry: 'Try again',
  },
}

export function ServiceUnavailableOverlay({ onBack, onRetry, busy = false }: {
  onBack: () => void
  onRetry: () => void
  busy?: boolean
}) {
  if (typeof document === 'undefined') return null
  const isEnglish = !document.documentElement.lang.toLowerCase().startsWith('zh')
  const text = isEnglish ? copy.en : copy.zh
  return createPortal(
    <div className={css.overlay} role="alertdialog" aria-modal="true" aria-labelledby="uouo-office-unavailable-title">
      <section className={css.card}>
        <div className={css.logo} aria-hidden="true">u</div>
        <h1 id="uouo-office-unavailable-title">{text.title}</h1>
        <p>{text.description}</p>
        <div className={css.actions}>
          <button type="button" className={css.secondary} onClick={onBack}>{text.back}</button>
          <button type="button" className={css.primary} disabled={busy} onClick={onRetry}>{text.retry}</button>
        </div>
      </section>
    </div>,
    document.body,
  )
}
