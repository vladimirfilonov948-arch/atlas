export const methods = {
  strength: {label:'Сила', reps:'1–5', sets:'2–5', rest:'3–5 мин', rir:'2–3', minReps:3,maxReps:5,workSets:3,restSeconds:180,targetRir:3,tempo:'2–0–X–0'},
  growth: {label:'Гипертрофия', reps:'6–15', sets:'2–4', rest:'1,5–3 мин', rir:'1–3', minReps:6,maxReps:15,workSets:3,restSeconds:120,targetRir:2,tempo:'2–0–1–0'},
  endurance: {label:'Выносливость', reps:'от 15', sets:'2–3', rest:'45–90 с', rir:'2–4', minReps:15,maxReps:20,workSets:2,restSeconds:60,targetRir:3,tempo:'2–0–1–0'}
}
export type Method = keyof typeof methods
export const methodNames = {strength:'Сила',growth:'Гипертрофия',endurance:'Выносливость'}
export function readTempo(raw: unknown, estimate:number) {
  const phases = typeof raw === 'string' ? raw.trim().toUpperCase().split(/[-–]/) : []
  if (phases.length !== 4 || phases.some((v,i) => !(i === 2 && v === 'X') && !/^\d{1,2}$/.test(v))) throw new Error('Укажи четыре фазы темпа. X допустим на подъёме.')
  const seconds = phases.includes('X') ? estimate : phases.reduce((s,p) => s+Number(p),0)
  if (!(seconds > 0 && seconds <= 120)) throw new Error('Проверь длительность повторения.')
  return {tempo:phases.join('–'),secondsPerRep:seconds}
}
export const weightMethods: [string,string][] = [
  ['Классические подходы','Для освоения упражнения. Одинаковый рабочий вес помогает сопоставлять подходы.'],
  ['Восходящая пирамида','При освоенной технике постепенно повышай вес. Каждый рабочий подход записывай отдельно.'],
  ['Обратная пирамида','После разминки начни с наиболее тяжёлого рабочего подхода, затем снижай вес. Для опытных.'],
  ['Top set + Back-off','Один тяжёлый рабочий подход и несколько облегчённых. Подходит при уверенном контроле нагрузки.'],
  ['Суперсет','Два упражнения подряд с коротким переходом. Оставь время на смену оборудования.'],
  ['Дроп-сет','После серии снизь вес и продолжи. Метод для опытных, утомление нарастает быстро.'],
  ['Rest-pause','Раздели серию на части короткими паузами. Требует контроля техники при утомлении.'],
  ['Круговая тренировка','Выполни несколько упражнений по очереди, затем отдохни. Выбирай знакомые движения.']
]
