export function measurementBounds(card: Element) {
  const box = (node: Element) => node.getBoundingClientRect().toJSON() as DOMRect
  const text = (node: Element) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    return Array.from(range.getClientRects(), rect => rect.toJSON() as DOMRect)
  }
  const bounds = (node: Element) => {
    const style = getComputedStyle(node)
    return { element: node.className || node.tagName, rect: box(node), minWidth: style.minWidth,
      columns: style.gridTemplateColumns, paddingLeft: parseFloat(style.paddingLeft), paddingRight: parseFloat(style.paddingRight),
      borderLeft: parseFloat(style.borderLeftWidth), borderRight: parseFloat(style.borderRightWidth), overflowX: style.overflowX }
  }
  const list = card.querySelector('.insight-body-list')!
  return {
    card: bounds(card), list: bounds(list), viewport: innerWidth, documentWidth: document.documentElement.scrollWidth,
    ancestors: Array.from((function* () {
      for (let node = card.parentElement; node; node = node.parentElement) yield bounds(node)
    })()),
    rows: Array.from(list.children, row => {
      const name = row.querySelector('dt')!
      const value = row.querySelector('dd')!
      const delta = row.querySelector('small')
      const range = document.createRange()
      const words = Array.from(name.textContent!.matchAll(/\S+/g), match => {
        range.setStart(name.firstChild!, match.index)
        range.setEnd(name.firstChild!, match.index + match[0].length)
        return range.getClientRects().length
      })
      return { rect: box(row), columns: getComputedStyle(row).gridTemplateColumns,
        name: name.textContent, value: value.textContent, nameRects: text(name), valueRects: text(value), words,
        delta: delta?.textContent ?? null, deltaRects: delta ? text(delta) : [] }
    }),
  }
}
