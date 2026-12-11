import { useMemo } from 'react'
import { Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  Autocomplete,
  Collection,
  Dialog,
  Header,
  Input,
  Menu,
  MenuItem,
  MenuSection,
  Modal,
  ModalOverlay,
  SearchField,
  useFilter,
} from 'react-aria-components'
import { resolveCommands, type CommandContext } from '../lib/commands'

/**
 * Ctrl/Cmd K: search and run a command (spec §14.3). A modal dialog holding an Autocomplete:
 * the field keeps focus while the arrow keys move through the list and Enter runs the command.
 */
export function CommandPalette({ open, onOpenChange, context }: { open: boolean; onOpenChange: (open: boolean) => void; context: CommandContext }) {
  const { t } = useTranslation()
  const { contains } = useFilter({ sensitivity: 'base' })
  const sections = useMemo(() => resolveCommands(context), [context])
  const run = new Map(sections.flatMap((s) => s.items.map((i) => [i.id, i.run] as const)))

  return (
    <ModalOverlay isOpen={open} onOpenChange={onOpenChange} isDismissable className="ui-overlay">
      <Modal className="ui-modal palette-modal">
        <Dialog aria-label={t('palette.label')} className="palette">
          <Autocomplete filter={contains}>
            <SearchField
              aria-label={t('palette.search')}
              autoFocus
              className="palette-search"
              // Escape closes the palette at once, rather than first clearing the text.
              onKeyDown={(e) => {
                if (e.key === 'Escape') onOpenChange(false)
              }}
            >
              <Search size={16} aria-hidden />
              <Input placeholder={t('palette.placeholder')} />
              <kbd>Esc</kbd>
            </SearchField>
            <Menu
              items={sections}
              className="palette-list"
              aria-label={t('palette.label')}
              onAction={(key) => {
                onOpenChange(false)
                run.get(String(key))?.()
              }}
              renderEmptyState={() => <p className="palette-empty">{t('palette.empty')}</p>}
            >
              {(section) => (
                <MenuSection id={section.section} className="palette-section">
                  <Header className="palette-section-title">{t(`palette.section.${section.section}`)}</Header>
                  <Collection items={section.items}>
                    {(item) => (
                      <MenuItem id={item.id} textValue={item.textValue} className="palette-item">
                        <span className="grow">{item.label}</span>
                        {item.hint && <span className="palette-hint">{item.hint}</span>}
                        <kbd>Enter</kbd>
                      </MenuItem>
                    )}
                  </Collection>
                </MenuSection>
              )}
            </Menu>
          </Autocomplete>
          <div className="palette-foot" aria-hidden>
            <span><kbd>↑</kbd> <kbd>↓</kbd> {t('palette.move')}</span>
            <span><kbd>Enter</kbd> {t('palette.run')}</span>
            <span><kbd>Esc</kbd> {t('palette.close')}</span>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}
