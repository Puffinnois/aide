The whole window accepts a statement file while one is dragged over it.

`components/import/DropTarget.tsx`, mounted once by the import provider. It appears only while files are dragged over the window and disappears on drop or when the drag leaves.

- A wash of `bg` over the window, then a frame inset `space-4` (`space-2` below 760px): 2px dashed `accent` border, `accent-soft` ground, `radius-xl`. The title uses `figure-sm`; the body names the formats and says the file stays on the computer.
- It is not the only way in: the "Import a statement" button, the empty state's "Choose a file" and the palette open the file picker, so the keyboard path is complete.

You provide nothing: the text counts the dragged files ("Drop to import these 2 files").
