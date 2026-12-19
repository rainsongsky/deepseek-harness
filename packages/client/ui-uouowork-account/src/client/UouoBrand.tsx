/** Uouo Work marks and wordmarks for the sidebar and blank-session home. */
import type { HeroBrandMarkOwnerProps, HeroBrandTitleOwnerProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SidebarBrandMarkOwnerProps, SidebarBrandNameOwnerProps } from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import css from './UouoBrand.module.css'

type UouoBrandMarkProps = HeroBrandMarkOwnerProps & PropsLocale<'uouowork.account'>

/**
 * Render the Uouo monogram at the requested size.
 * @param props - host-requested mark size and optional class.
 * @returns the accessible decorative mark.
 */
export function UouoBrandMark({ size, className, t }: UouoBrandMarkProps) {
  return <span aria-hidden="true" className={[css.mark, className].filter(Boolean).join(' ')}
    style={{ width: size, height: size, fontSize: size * 0.58 }}>{t('brandMark')}</span>
}

type UouoSidebarBrandMarkProps = SidebarBrandMarkOwnerProps & PropsLocale<'uouowork.account'>

/**
 * Render the Uouo sidebar monogram.
 * @param props - requested mark size and localized labels.
 * @returns the decorative mark.
 */
export function UouoSidebarBrandMark({ size, t }: UouoSidebarBrandMarkProps) {
  return <span aria-hidden="true" className={css.mark}
    style={{ width: size, height: size, fontSize: size * 0.58 }}>{t('brandMark')}</span>
}

/**
 * Render the uouo.work wordmark in the sidebar.
 * @param props - localized account labels.
 * @returns the product wordmark.
 */
export function UouoBrandName({ t }: PropsLocale<'uouowork.account'> & SidebarBrandNameOwnerProps) {
  return <span className={css.wordmark}>{t('brandName')}</span>
}

type UouoHeroTitleProps = HeroBrandTitleOwnerProps & PropsLocale<'uouowork.account'>

/**
 * Render uouo.work for the default blank home and preserve embedding headlines.
 * @param props - blank-home headline and localized account labels.
 * @returns the hero title.
 */
export function UouoHeroTitle({ title, isDefault, t }: UouoHeroTitleProps) {
  return <span className={css.heroTitle}>{isDefault ? t('brandName') : title}</span>
}
