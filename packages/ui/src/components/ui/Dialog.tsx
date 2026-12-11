import type { ReactNode } from 'react'
import { Dialog as AriaDialog, Heading, Modal, ModalOverlay, type ModalOverlayProps } from 'react-aria-components'

export interface DialogProps extends Omit<ModalOverlayProps, 'children' | 'className'> {
  title: string
  /** A sentence under the title. */
  description?: ReactNode
  /** Buttons, right-aligned. The safe choice comes first. */
  actions?: ReactNode
  children?: ReactNode
  /** alertdialog for the few confirmations Aide asks for (removing an account). */
  role?: 'dialog' | 'alertdialog'
  /** large: a few choices with explanations (the import's questions). wide: a table (its column check). */
  size?: 'medium' | 'large' | 'wide'
}

/**
 * A modal dialog. Aide prefers undo to confirmation, so this is for questions that need an answer
 * before anything can happen, and for the one destructive action the core cannot undo.
 */
export function Dialog({ title, description, actions, children, role = 'dialog', size = 'medium', isDismissable = true, ...overlay }: DialogProps) {
  return (
    <ModalOverlay {...overlay} isDismissable={isDismissable} className="ui-overlay">
      <Modal className={size === 'medium' ? 'ui-modal' : `ui-modal ${size}`}>
        <AriaDialog role={role} className="ui-dialog">
          <Heading slot="title" className="ui-dialog-title">{title}</Heading>
          {description && <p className="ui-dialog-description">{description}</p>}
          {children}
          {actions && <div className="ui-dialog-actions">{actions}</div>}
        </AriaDialog>
      </Modal>
    </ModalOverlay>
  )
}

export { DialogTrigger } from 'react-aria-components'
