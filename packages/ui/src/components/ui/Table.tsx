import {
  Cell as AriaCell,
  Column as AriaColumn,
  Row as AriaRow,
  Table as AriaTable,
  composeRenderProps,
  type CellProps as AriaCellProps,
  type ColumnProps as AriaColumnProps,
  type RowProps,
  type TableProps,
} from 'react-aria-components'

export { TableBody, TableHeader } from 'react-aria-components'

/** A data table with keyboard navigation between cells. Give it an aria-label. */
export function Table({ className, ...props }: TableProps) {
  return (
    <div className="ui-table-wrap">
      <AriaTable {...props} className={composeRenderProps(className, (extra) => ['ui-table', extra].filter(Boolean).join(' '))} />
    </div>
  )
}

export interface ColumnProps extends AriaColumnProps {
  /** Amounts and dates line up on the right. */
  align?: 'start' | 'end'
}

export function Column({ align = 'start', ...props }: ColumnProps) {
  return <AriaColumn {...props} className={align === 'end' ? 'ui-column end' : 'ui-column'} />
}

export function Row<T extends object>({ className, ...props }: RowProps<T>) {
  return <AriaRow {...props} className={composeRenderProps(className, (extra) => ['ui-row', extra].filter(Boolean).join(' '))} />
}

export interface CellProps extends AriaCellProps {
  align?: 'start' | 'end'
  /** Tabular figures, for amounts. */
  numeric?: boolean
}

export function Cell({ align = 'start', numeric = false, className, ...props }: CellProps) {
  return (
    <AriaCell
      {...props}
      className={composeRenderProps(className, (extra) =>
        ['ui-cell', align === 'end' && 'end', numeric && 'num', extra].filter(Boolean).join(' '),
      )}
    />
  )
}
