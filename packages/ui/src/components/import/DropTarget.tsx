import { useTranslation } from 'react-i18next'

/**
 * Shown over the whole window while files are dragged over it (design: Import.dc.html, "Drop").
 * Browsers do not give a dragged file's name before the drop, so it says how many files instead.
 * A pointer-only affordance: the keyboard path is the "Import a statement" button and command.
 */
export function DropTarget({ count }: { count: number }) {
  const { t } = useTranslation()
  if (count === 0) return null
  return (
    <div className="drop-target" aria-hidden>
      <div className="drop-target-frame">
        <div>
          <div className="drop-target-title">{t('import.drop.title', { count })}</div>
          <p className="drop-target-body">{t('import.drop.body')}</p>
        </div>
      </div>
    </div>
  )
}
