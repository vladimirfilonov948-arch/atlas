import { weightMethods } from '../../domain/trainingMethods'
import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronDown, Info, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { atlasRepository } from '../../data/repository'
import { errorMessage } from '../formFields'
import { useWellness } from './useWellness'

const sectionHelp: Record<string, string> = {
  '/' : 'Здесь можно начать занятие или вернуться к текущему подходу.',
  '/dashboard': 'Выбери в настройках показатели, которые хочешь видеть здесь.',
  '/calendar': 'Здесь можно настроить цикл, распределить тренировки по дням или перенести занятие.',
  '/nutrition': 'Здесь видны расчётные ориентиры по питанию. Учёт воды и дневных калорий можно включить отдельно.',
  '/measurements': 'Записывай вес и обхваты. Средние значения помогают увидеть динамику.',
  '/analytics': 'Здесь АТЛАС сравнивает подтверждённые результаты, показывает объём и прогнозы.',
  '/settings': 'Здесь можно настроить профиль, главную страницу, обучение и резервные копии.',
}
const topics: Record<string, [string,string][]> = {
  '/calendar': [
    ['Тренировочный цикл', 'Период с целью, расписанием и настройками нагрузки.'],
    ['Периодизация', 'Чередование нагрузки по неделям. Меняй программу и расписание отдельно.'],
    ['Тяжёлая, средняя и лёгкая недели', 'Тип недели задаёт коэффициенты веса, подходов и целевого запаса повторений.'],
  ],
  '/workouts': [
    ...weightMethods,
    ['Тренировочный шаблон', 'Стартовый план упражнений и этапов, который можно повторять и менять по ходу занятия.'],
    ['Рабочие и разминочные подходы', 'Рабочие формируют основную нагрузку. Разминочные отмечаются отдельно.'],
    ['Двойная и линейная прогрессия', 'Двойная сначала повышает цель по повторениям. Линейная предлагает шаг веса при выполнении заданных условий.'],
    ['RIR', 'Сколько повторений могло остаться в запасе. Оценка необязательна для записи подхода.'],
    ['Типы нагрузки', 'Вес можно считать общим, на одну гантель или дополнительным к весу тела. У противовеса меньший вес означает более сложное движение.'],
    ['Щадящая нагрузка', 'Временная настройка подходов, веса и отдыха в текущем занятии.'],
  ],
  '/nutrition': [['Расчёт питания', 'Оценка калорийности, БЖУ и воды по профилю, нагрузке и цели. Дневной учёт хранится отдельно.']],
  '/analytics': [
    ['Аналитические показатели', 'Объём складывается из фактических весов и повторений. Косвенная нагрузка показана отдельно.'],
    ['Прогнозирование', 'Траектория появляется при накоплении сопоставимой истории. Она зависит от будущих тренировок.'],
  ],
}

const guideChapters: Record<string, string> = {
  '/calendar': 'schedule',
  '/workouts': 'workouts',
  '/nutrition': 'nutrition',
  '/analytics': 'oracle',
}

export function ContextHelp({ path, intro = false, action }: { path: string; intro?: boolean; action?: ReactNode }) {
  const { data } = useWellness()
  const [error, setError] = useState<string>()
  const [expanded, setExpanded] = useState(false)
  const panelId = useId()
  if (!data || data.settings.helpDisabled) return action && <div className="context-help-actions">{action}</div>
  const activeWorkout = path.startsWith('/workouts/session/')
  if (activeWorkout) {
    if (intro) return null
    path = '/workouts'
  }
  const tip = sectionHelp[path]
  if (!tip && !topics[path]) return null
  const first = tip && !data.settings.helpSeen.includes(path)
  if (intro ? !first : !topics[path]) return null
  const content = <>
    {topics[path]?.map(([title, text]) => <details className="context-topic" key={title}>
      <summary>{title}<Info size={15} aria-hidden="true" /></summary><p>{text}</p>
    </details>)}
    <Link className="data-button" to={'/settings?guide=' + (activeWorkout ? 'session' : guideChapters[path])}>Открыть руководство</Link>
  </>
  if (action) return <aside aria-label="Подсказки раздела" className="context-help-inline">
    <div className="context-help-actions">
      {action}
      <button type="button" className="data-button" aria-expanded={expanded} aria-controls={panelId}
        onClick={() => setExpanded(!expanded)}>Подсказки <ChevronDown size={16} aria-hidden="true" /></button>
    </div>
    <div id={panelId} className="context-help" hidden={!expanded}>{content}</div>
  </aside>
  return <aside className={intro ? 'context-help context-intro' : 'context-help'} aria-label="Подсказки раздела">
    {intro && first && <div className="context-tip"><Info size={17} aria-hidden="true" /><p>{tip}</p>
      <button type="button" className="icon-button" aria-label="Закрыть подсказку" onClick={() =>
        void atlasRepository.noteHelp(path).catch((cause: unknown) => setError(errorMessage(cause)))}><X size={17} /></button></div>}
    {!intro && topics[path] && <details className={path === '/nutrition' ? undefined : 'atlas-centered-disclosure'}><summary><Info size={16} aria-hidden="true" /> Подсказки</summary>
      {content}
    </details>}
    {error && <p className="storage-error" role="alert">{error}</p>}
  </aside>
}

export function HelpSettings() {
  const { data } = useWellness()
  const [notice, setNotice] = useState('')
  if (!data) return null
  async function save(disabled: boolean, reset: boolean) {
    try {
      await atlasRepository.saveWellness({ helpDisabled: disabled, ...(reset ? { helpSeen: [] } : {}) })
      setNotice(reset ? 'Подсказки снова появятся при открытии разделов.' : 'Настройка сохранена.')
    } catch (cause) { setNotice(errorMessage(cause)) }
  }
  return <section className="surface atlas-panel">
    <h2>Руководство и подсказки</h2>
    <Link className="data-button" to="/settings?guide=start">Руководство пользователя</Link>
    <label className="starter-check"><input type="checkbox" checked={!data.settings.helpDisabled}
      onChange={(event) => void save(!event.currentTarget.checked, false)} /> Показывать подсказки</label>
    <button className="data-button" type="button" onClick={() => void save(false, true)}>Запустить обучение снова</button>
    {notice && <p role="status" className="data-description">{notice}</p>}
  </section>
}
