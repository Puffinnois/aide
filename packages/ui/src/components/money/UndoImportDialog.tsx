import { useTranslation } from 'react-i18next'
import type { ImportRun } from '@aide/shared'
import { useUndoImport } from '../../lib/mailQueries'
import { shorten } from '../../lib/mailModel'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { showToast } from '../ui/toastStore'

/**
 * "Undo the import of …?" The one place that asks: what the import added is deleted, with what
 * the user made of it, and only importing the file again brings it back.
 */
export function UndoImportDialog({ run, fromEmail, onClose }: { run: Pick<ImportRun, 'id' | 'filename' | 'newCount'>; fromEmail: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const undo = useUndoImport()
  const name = shorten(run.filename ?? t('money.imports.unnamed'))
  return (
    <Dialog
      isOpen
      role="alertdialog"
      onOpenChange={(open) => !open && onClose()}
      title={t('money.imports.confirm.title', { name })}
      description={run.newCount > 0 ? t('money.imports.confirm.body', { count: run.newCount }) : t('money.imports.confirm.bodyNone')}
    >
      <p className="ui-dialog-description">{t(fromEmail ? 'money.imports.confirm.againEmail' : 'money.imports.confirm.againFile')}</p>
      {undo.isError && (
        <p className="field-error" role="alert">
          {t('money.imports.confirm.failed')}
        </p>
      )}
      <div className="ui-dialog-actions">
        <Button variant="ghost" onPress={onClose} autoFocus>
          {t('money.imports.confirm.keep')}
        </Button>
        <Button
          variant="danger"
          isDisabled={undo.isPending}
          onPress={() =>
            // Not `mutate`'s own callback: what asked can be gone before the answer, with the import.
            void undo.mutateAsync(run.id).then(
              () => {
                showToast({ message: t('money.imports.confirm.done', { name }) })
                onClose()
              },
              () => {},
            )
          }
        >
          {t('money.imports.confirm.confirm')}
        </Button>
      </div>
    </Dialog>
  )
}
