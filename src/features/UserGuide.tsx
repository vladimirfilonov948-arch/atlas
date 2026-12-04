import { Fragment, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Field } from './formFields'
import markdown from '../../USER_GUIDE.md?raw'

const chapters = markdown.trim().split(/\n## /).slice(1).map(chapter => {
  const [heading = '', ...lines] = chapter.split('\n')
  const explicit = heading.match(/^(.*?)\s+\{#([a-z-]+)\}$/)
  const title = explicit?.[1] ?? heading
  const id = explicit?.[2] ?? title.toLocaleLowerCase('ru').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '')
  return { id, title, body: lines.join('\n').trim() }
})

function inline(text: string) {
  return text.split(/(\[[^\]]+\]\(https:\/\/[^\s)]+\))/g).map((part, index) => {
    const link = part.match(/^\[([^\]]+)\]\((https:\/\/[^\s)]+)\)$/)
    return link ? <a key={index} href={link[2]}>{link[1]}</a> : <Fragment key={index}>{part}</Fragment>
  })
}

function GuideContent({ body }: { body: string }) {
  return body.split(/\n\s*\n/).map((block, index) => {
    if (block.startsWith('- ') || /^\d+\. /.test(block)) {
      const List = block.startsWith('- ') ? 'ul' : 'ol'
      return <List key={index}>{block.split('\n').map((line, item) =>
        <li key={item}>{inline(line.replace(/^(?:-|\d+\.) /, ''))}</li>)}</List>
    }
    return <p key={index}>{inline(block.replace(/\n/g, ' '))}</p>
  })
}

export function UserGuide({ chapter }: { chapter: string }) {
  const [query, setQuery] = useState('')
  const navigate = useNavigate()
  const term = query.trim().toLocaleLowerCase('ru')
  const results = term ? chapters.filter(({ title, body }) => (title + '\n' + body).toLocaleLowerCase('ru').includes(term)) : chapters
  const selected = results.find(item => item.id === chapter) ?? results[0]

  return <section className="surface atlas-panel user-guide" aria-label="Руководство пользователя">
    <div className="user-guide-controls">
      <Link to="/settings" className="data-button">К настройкам</Link>
      <button type="button" className="data-button" onClick={() => window.print()}>Печать / PDF</button>
    </div>
    <div className="user-guide-controls">
      <Field label="Поиск по руководству"><input type="search" value={query} onChange={event => setQuery(event.target.value)} /></Field>
      <Field label="Глава"><select value={selected?.id ?? ''} disabled={!selected}
        onChange={event => void navigate('/settings?guide=' + encodeURIComponent(event.target.value), { replace: true })}>
        {!selected && <option value="">Нет совпадений</option>}
        {results.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
      </select></Field>
    </div>
    {term && <p className="data-description" role="status">{results.length ? 'Найдено глав: ' + results.length : 'Совпадений нет.'}</p>}
    {chapters.map(({ id, title, body }) => <article key={id} data-current={id === selected?.id}>
      <h2>{title}</h2><GuideContent body={body} />
    </article>)}
  </section>
}
