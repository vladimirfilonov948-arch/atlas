import { Link } from 'react-router-dom'
import { Compass } from 'lucide-react'
import { atlasRepository } from '../../data/repository'
import { useStoredData } from '../useStoredData'

const load = () => atlasRepository.getStarterContext()

export function StarterOffer() {
  const { data } = useStoredData(load)
  if (!data || data.onboarding?.dismissed || (!data.onboarding && data.hadData)) return null
  return <section className="surface atlas-panel starter-offer" aria-label="Персональный старт">
    <div><h2><Compass size={24} aria-hidden="true" /> Персональный старт</h2>
      <p className="data-description">Пять шагов, чтобы подобрать программу и расписание.</p></div>
    <Link className="data-button data-button-accent" to="/start">{data.onboarding ? 'Продолжить настройку' : 'Подобрать программу'}</Link>
  </section>
}
