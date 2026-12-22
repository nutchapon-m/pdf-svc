import { createContext, useContext, useEffect, useState, useSyncExternalStore, type RefObject } from 'react'
import type { EditorCore, UiState } from '../core/editor'

/** Phones and tablets: far less memory for a page than a computer has. */
export const onPhone = matchMedia('(pointer: coarse)').matches

export const EditorContext = createContext<EditorCore | null>(null)

export function useEditor(): EditorCore {
  const editor = useContext(EditorContext)
  if (!editor) throw new Error('EditorContext is missing')
  // `editor.t` changes with the language, so everything that can call it re-renders with it.
  useSyncExternalStore(editor.subscribe, () => editor.state.locale)
  return editor
}

/** Re-renders only when the selected value changes, so `select` must return a stable value. */
export function useUi<T>(select: (state: UiState) => T): T {
  const editor = useEditor()
  return useSyncExternalStore(editor.subscribe, () => select(editor.getState()))
}

/** True while the element is in or near the visible part of its scroll container. */
export function useNear(ref: RefObject<HTMLElement | null>, margin: number): boolean {
  const [near, setNear] = useState(false)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new IntersectionObserver((entries) => setNear(entries.at(-1)!.isIntersecting), {
      root: element.closest('[data-scroller]'),
      rootMargin: `${margin}px 0px`,
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref, margin])
  return near
}

/** Keeps the current thumbnail in view while the main document scrolls. */
export function useFollowCurrent(root: RefObject<HTMLElement | null>) {
  const current = useUi((s) => s.currentPage)
  useEffect(() => {
    const list = root.current?.querySelector<HTMLElement>('.sidebar ol')
    const item = list?.children[current - 1] as HTMLElement | undefined
    if (!list || !item) return
    const top = item.offsetTop - list.offsetTop
    if (top < list.scrollTop || top + item.offsetHeight > list.scrollTop + list.clientHeight) {
      // Not scrollIntoView: that would also scroll the host page.
      list.scrollTo({ top: top - list.clientHeight / 3 })
    }
  }, [root, current])
}
