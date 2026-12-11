import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  Button as AriaButton,
  Text,
  UNSTABLE_Toast as AriaToast,
  UNSTABLE_ToastContent as ToastContentSlot,
  UNSTABLE_ToastRegion as ToastRegion,
} from 'react-aria-components'
import { toastQueue } from './toastStore'
import { Button } from './Button'

/** Where toasts appear: bottom centre, above the Ask button. Mount once, in the app shell. */
export function Toasts() {
  const { t } = useTranslation()
  return (
    <ToastRegion queue={toastQueue} className="ui-toast-region" aria-label={t('ui.notifications')}>
      {({ toast }) => (
        <AriaToast toast={toast} className="ui-toast">
          <ToastContentSlot className="ui-toast-content">
            <Text slot="title">{toast.content.message}</Text>
          </ToastContentSlot>
          {toast.content.undo && (
            <Button
              size="small"
              onPress={() => {
                toast.content.undo?.()
                toastQueue.close(toast.key)
              }}
            >
              {t('ui.undo')}
            </Button>
          )}
          <AriaButton slot="close" className="ui-button ghost small icon" aria-label={t('ui.close')}>
            <X size={14} aria-hidden />
          </AriaButton>
        </AriaToast>
      )}
    </ToastRegion>
  )
}
