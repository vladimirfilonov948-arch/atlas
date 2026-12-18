import { useMemo, useState } from 'react'
import { ChartNoAxesCombined, Dumbbell, Split, Network } from 'lucide-react'
import { Stat } from './Stat'
import { Link } from 'react-router-dom'
import { todayDate } from '../../domain/dates'
import { activeCycle } from '../../domain/measurements'
import { profileAxes, profileGroups, profilePeriods, trainingProfile } from '../../domain/trainingProfile'
import type { ProfileGroup, ProfilePeriod } from '../../domain/trainingProfile'
import { muscles } from '../../domain/workouts'
import { Choices, Field } from '../formFields'
import type { loadSchedule } from '../calendar/PlannedWorkout'

type Data = Awaited<ReturnType<typeof loadSchedule>>
type Profile = ReturnType<typeof trainingProfile>
const amount = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })
const point = (axis: number, radius: number) => [180 + Math.sin(axis * Math.PI / 3) * radius, 155 - Math.cos(axis * Math.PI / 3) * radius]
const ring = (radius: number) => profileAxes.map((_, index) => point(index, radius).join(',')).join(' ')

function Radar({ profile, selected, choose }: { profile: Profile; selected: ProfileGroup; choose?: (group: ProfileGroup) => void }) {
  const points = profileAxes.map((id, index) => point(index, profile.max ? profile.groups[id].direct / profile.max * 109 : 0))
  return <svg className="profile-radar" viewBox="0 0 360 310" role={choose ? 'group' : 'img'} aria-label="Распределённый эквивалент по шести группам мышц">
    {[109, 81.75, 54.5, 27.25].map((radius) => <polygon className="profile-grid" key={radius} points={ring(radius)} />)}
    {profileAxes.map((id, index) => {
      const [x, y] = point(index, 109)
      return <line key={id} className="profile-grid" x1="180" y1="155" x2={x} y2={y} />
    })}
    {profile.max > 0 && <polygon className="profile-shape" points={points.map((entry) => entry.join(',')).join(' ')} />}
    {profileAxes.map((id, index) => {
      const [x, y] = point(index, 140)
      const [cx, cy] = points[index]!
      const name = profileGroups[id].name
      return <g className="profile-axis" data-selected={id === selected} key={id} role={choose ? 'button' : undefined}
        aria-label={choose ? `Выбрать: ${name}` : undefined} tabIndex={choose ? 0 : undefined} onClick={choose && (() => choose(id))}
        onKeyDown={choose && ((event) => {
          if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(id) }
        })}>
        {profile.groups[id].direct > 0 && <circle className="profile-vertex" cx={cx} cy={cy} r={id === selected ? 5.5 : 3.5} />}
        <text x={x} y={y} dy=".34em" textAnchor="middle">{name.toUpperCase()}</text>
      </g>
    })}
  </svg>
}

function LoadBreakdown({ value }: { value: { directSets: number; direct: number; indirect: number } }) {
  return <dl className="profile-load">
    <div><dt>Прямые</dt><dd>{value.directSets}</dd></div>
    <div><dt>Распред.</dt><dd>{amount.format(value.direct)}</dd></div>
    <div><dt>Косвенные</dt><dd>{amount.format(value.indirect)}</dd></div>
  </dl>
}

export function TrainingProfilePanel({ data, compact = false }: { data?: Data | undefined; compact?: boolean }) {
  const today = todayDate()
  const [period, setPeriod] = useState<ProfilePeriod>('week')
  const [cycleId, setCycle] = useState('')
  const [chosen, choose] = useState<ProfileGroup>()
  const cycles = data?.cycles ?? []
  const cycle = cycles.find(({ id }) => id === cycleId) ?? activeCycle(cycles, today) ?? cycles.at(0)
  const profile = useMemo(() => trainingProfile(data?.sessions ?? [], data?.planned ?? [], today, period, cycle), [data, today, period, cycle])
  const id = chosen ?? profile.selected
  const detail = profile.groups[id]
  return <section className={`surface atlas-panel profile-panel${compact ? ' profile-compact' : ''}`} id={compact ? undefined : 'training-profile'} aria-label="Тренировочный профиль">
    <header className="profile-header atlas-balanced-heading"><div><h2>Тренировочный профиль</h2>
      <p className="data-description">{compact ? 'Последние семь дней' : 'Прямые подходы и распределённый эквивалент'}</p></div>
      <ChartNoAxesCombined size={18} aria-hidden="true" />
    </header>
    {!compact && <>
      <div className="catalog-chips profile-periods" role="group" aria-label="Период тренировочного профиля">
        {Object.entries(profilePeriods).map(([key, label]) => <button type="button" key={key} aria-pressed={key === period}
          onClick={() => { setPeriod(key as ProfilePeriod); choose(undefined) }}>{label}</button>)}
      </div>
      {period === 'cycle' && cycles.length > 0 && <Field label="Цикл для профиля"><Choices value={cycle?.id}
        options={Object.fromEntries(cycles.map(({ id, name }) => [id, name]))} onChange={(event) => { setCycle(event.target.value); choose(undefined) }} /></Field>}
    </>}
    <div className="profile-layout" data-populated={profile.max > 0}>
      <div className="profile-visual">{profile.max > 0 ? <>
      <Radar key={`${period}:${cycleId}`} profile={profile} selected={id} {...(!compact ? { choose } : {})} />
      <p className="profile-scale">{compact ? 'Шкала распределённого эквивалента относительно максимума' :
        <>Максимум за период <b>{amount.format(profile.max)} экв. подх.</b></>}</p>
    </> : <p className="profile-empty">{period === 'cycle' && !cycle ? 'Выбрать пока не из чего. Добавь тренировочный цикл.' :
      'За этот период нет подтверждённых рабочих подходов с прямой нагрузкой.'}</p>}</div>
    {compact ? <Link className="return-link" to="/analytics#training-profile">Открыть тренировочный профиль</Link> : <div className="profile-readout">
      {(profile.max > 0 || profileAxes.some((key) => profile.groups[key].indirect > 0)) && <>
        <div className="profile-values" role="group" aria-label="Объём по группам мышц">
          {profileAxes.map((key) => <button type="button" key={key} aria-pressed={id === key} onClick={() => choose(key)}>
            <span>{profileGroups[key].name}</span><strong>{profile.groups[key].directSets}</strong><small>прямых подх.</small><small>{amount.format(profile.groups[key].direct)} распр.</small>
          </button>)}
        </div>
        <div className="profile-details" aria-live="polite">
          <h3>{profileGroups[id].name}</h3>
          <dl className="profile-totals">
            <Stat icon={Dumbbell} label="Прямые подходы">{detail.directSets}</Stat>
            <Stat icon={Split} label="Распределённый эквивалент">{amount.format(detail.direct)}</Stat>
            <Stat icon={Network} label="Косвенное участие">{amount.format(detail.indirect)}</Stat>

          </dl>
          {profile.max > 0 && <progress aria-label="Относительная прямая нагрузка" aria-valuetext={`${Math.round(detail.direct / profile.max * 100)}% от максимума периода`} value={detail.direct} max={profile.max} />}
          <details className="workout-disclosure profile-method">
            <summary>Как считается нагрузка</summary>
            <p className="data-description">Каждый рабочий подход делится поровну между основными мышцами, записанными при старте занятия. На диаграмме внешний контур соответствует наибольшему распределённому эквиваленту за выбранный период. При смене периода масштаб меняется.</p>
          </details>
          <ul className="profile-breakdown">{[...detail.muscles].map(([muscle, value]) => <li key={muscle}>
            <span>{muscles[muscle]}</span><LoadBreakdown value={value} />
          </li>)}</ul>
          {detail.exercises.size > 0 && <details className="workout-disclosure"><summary>Упражнения выбранной группы</summary>
            <ul className="profile-breakdown">{[...detail.exercises].map(([exerciseId, value]) => <li key={exerciseId}>
              <span>{value.name}</span><LoadBreakdown value={value} />
            </li>)}</ul>
          </details>}
        </div>
      </>}
      {profile.unclassified > 0 && <p className="data-description">Без сохранённых основных мышц: {profile.unclassified} рабочих подходов.</p>}
    </div>}
    </div>
  </section>
}
