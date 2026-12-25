/** Uouo Work marks and wordmarks for the sidebar and blank-session home. */
import { IconSparkleRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HeroBrandMarkOwnerProps, HeroBrandTitleOwnerProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SidebarBrandMarkOwnerProps, SidebarBrandNameOwnerProps } from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './UouoBrand.module.css'

type UouoBrandMarkProps = HeroBrandMarkOwnerProps & PropsLocale<'uouowork.account'>
type UouoAgentSparkleMarkProps = Pick<HeroBrandMarkOwnerProps, 'size'>

/** Render the shared Agent mode sparkle mark at the requested size. */
function UouoAgentSparkleMark({ size }: UouoAgentSparkleMarkProps) {
  return <span aria-hidden="true" className={css.mark} style={{ width: size, height: size }}>
    <IconSparkleRegular size={size} />
  </span>
}

/**
 * Render the Agent mode sparkle mark at the requested size.
 * @param props - host-requested mark size and localized labels.
 * @returns the accessible decorative mark.
 */
export function UouoBrandMark({ size }: UouoBrandMarkProps) {
  return <UouoAgentSparkleMark size={size} />
}

type UouoSidebarBrandMarkProps = SidebarBrandMarkOwnerProps & PropsLocale<'uouowork.account'>

/**
 * Render the Agent mode sparkle mark in the sidebar.
 * @param props - requested mark size and localized labels.
 * @returns the decorative mark.
 */
export function UouoSidebarBrandMark({ size }: UouoSidebarBrandMarkProps) {
  return <UouoAgentSparkleMark size={size} />
}

/**
 * Render the uouo.work Agent wordmark in the sidebar.
 * @param props - localized account labels.
 * @returns the product wordmark.
 */
export function UouoBrandName({ t }: PropsLocale<'uouowork.account'> & SidebarBrandNameOwnerProps) {
  return <span className={css.wordmark}>{t('brandName')} {t('agentName')}</span>
}

type UouoHeroTitleProps = HeroBrandTitleOwnerProps & PropsLocale<'uouowork.account'>

/**
 * Render uouo.work Agent for the default blank home and preserve embedding headlines.
 * @param props - blank-home headline and localized account labels.
 * @returns the hero title.
 */
export function UouoHeroTitle({ title, isDefault, t }: UouoHeroTitleProps) {
  return <span className={css.heroTitle}>{isDefault ? `${t('brandName')} ${t('agentName')}` : title}</span>
}
