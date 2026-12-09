import { Link } from 'react-router-dom'
import { atlasRepository } from '../../data/repository'
import { useStoredData } from '../useStoredData'

const load = () => atlasRepository.getStarterContext()

export function StarterOffer() {
  const { data } = useStoredData(load)
  if (!data) return null
  return <section className="surface atlas-panel starter-offer" aria-label="Персональный старт">
    <div><h2>Персональный старт</h2>
      <p className="data-description">Подбери программу под свои цели</p></div>
    <Link className="data-button data-button-accent" to="/start">{data.onboarding && !data.onboarding.dismissed ? 'Продолжить настройку' : 'Подобрать программу'}</Link>
  </section>
}
