import { Link } from 'react-router-dom'
import { atlasRepository } from '../../data/repository'
import { useStoredData } from '../useStoredData'

const load = () => atlasRepository.getStarterContext()

export function StarterOffer() {
  const { data } = useStoredData(load)
  if (!data) return null
  return <section className="surface atlas-panel starter-offer" aria-label="Персональный старт">
    <span className="day-art" aria-hidden />
    <div><h2>Персональный старт</h2>
      <p className="data-description">Выбери цель, место и дни тренировок. АТЛАС предложит программу.</p></div>
    <Link className="data-button data-button-accent" to="/start">{data.onboarding && !data.onboarding.dismissed ? 'Продолжить настройку' : 'Подобрать программу'}</Link>
  </section>
}
