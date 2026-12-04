import { expect, it } from 'vitest'
import { validateBackup } from '../src/data/backup'
import { comparePerformance, exercisePerformance, forecastProgression } from '../src/domain/guidedProgression'
import { createSession } from '../src/domain/sessions'
import type { Prescription } from '../src/domain/workouts'
import { at, date, exercises, fixture, program } from '../audit/fixture'

const kg = { ...exercises[0]!.prescription, kind:'external' as const, workSets:3, warmupSets:0,
  minReps:8, maxReps:12, baseWeight:37.125, weightStep:.375, rir:2 } as Prescription
const body: Prescription = { kind:'bodyweight', progression:'double', workSets:3, warmupSets:0,
  minReps:8,maxReps:12,rir:2,restSeconds:30,secondsPerRep:3 }
const seconds: Prescription = { kind:'timed', progression:'timed', workSets:3,warmupSets:0,
  restSeconds:30,durationSeconds:95,durationStep:7 }
const linear = { ...kg, progression:'linear', workSets:3 } as Prescription
const assisted = { ...linear, kind:'assisted', baseWeight:19.25, weightStep:.75 } as Prescription
const manual = { ...kg, progression:'manual' } as Prescription

function sample(prescription: Prescription, values: number[], weights?: number[], overrides: {active?: boolean; unlinked?: boolean; at?: number; light?: boolean}={}) {
  const started = overrides.at ?? at
  let id=0
  const workout={...program,items:[{...program.items[0]!,prescription}]}
  const move={...exercises[0]!,prescription}
  const session=createSession(workout,[move],[],started,()=>String(++id),[],true,date)
  session.endedAt=overrides.active ? null : started+60000
  if(overrides.light) session.week={cycleId:'test', cycleName:'Тест', type:'light', number:1,factors:{weightFactor:1,setFactor:1,rir:2}}
  const exercise=session.exercises[0]!
  if(overrides.unlinked) delete exercise.origin
  exercise.sets.forEach((set,i)=>{
    const value=values[i]
    if(value===undefined) return
    set.status='done'
    set.endedAt=started+5000*(i+1)
    set.actual={pain:false,notes:'',technique:'good', ...(prescription.kind==='timed'?{seconds:value}:{reps:value,rir:3}),
      ...('baseWeight' in prescription?{weight:weights?.[i]??prescription.baseWeight}:{})}
  })
  return {session,exercise}
}
const cases = [
  { id:'M01', p:kg, actual:[12,12,12], kind:'increase', weight:37.5, plan:24, total:36 },
  { id:'M02', p:kg, actual:[7,7,7], kind:'reps', weight:36.75, plan:24,total:21 },
  { id:'M03', p:linear, actual:[8,8,8], kind:'increase', weight:37.5, plan:24,total:24 },
  { id:'M04', p:assisted, actual:[8,8,8], kind:'increase', weight:18.5, plan:24,total:24 },
  { id:'M05', p:manual, actual:[12,12,12], kind:'manual', weight:37.125,plan:24,total:36 },
  { id:'M06', p:seconds, actual:[95,95,95], kind:'increase', seconds:102, plan:285,total:285 },
  { id:'M07', p:seconds, actual:[95,94,95], kind:'increase', workGoals:[{seconds:102},{seconds:94},{seconds:102}], plan:285,total:284 },
  { id:'M08', p:body, actual:[8,8,8], kind:'reps', reps:[9,9,9], plan:24,total:24 },
  { id:'M09', p:body, actual:[9,10,11], kind:'reps', reps:[10,11,12], plan:24,total:30 },
  { id:'M10', p:kg, actual:[12,12], kind:'reps', weight:37.125, reps:[12,12,8],plan:24,total:24 },
]
it.each(cases)('$id · независимый ожидаемый результат',({p,actual,kind,weight,seconds,reps,plan,total,workGoals})=>{
  const {session,exercise}=sample(p,actual)
  const forecast=forecastProgression(session,exercise)
  console.log('CONTROL',JSON.stringify({kind:forecast.recommendation.kind,goal:forecast.recommendation.proposed,plan:forecast.performance.plan,total:forecast.performance.total}))
  expect(forecast.recommendation.kind).toBe(kind)
  if(weight!==undefined) expect(forecast.recommendation.proposed.weight).toBe(weight)
  if(seconds!==undefined) expect(forecast.recommendation.proposed.seconds).toBe(seconds)
  if(workGoals!==undefined) expect(forecast.recommendation.proposed.workGoals).toEqual(workGoals)
  if(reps!==undefined) expect(forecast.recommendation.proposed.reps).toEqual(reps)
  expect(forecast.performance).toMatchObject({plan,total})
})

it('M11 · смешанная нагрузка: 7×30 + 9×34 + 8×35 = 796, индивидуальные цели без усреднения',()=>{
  const mixed={...kg,baseWeight:30,weightStep:1} as Prescription
  const {session,exercise}=sample(mixed,[7,9,8],[30,34,35])
  const result=forecastProgression(session,exercise)
  expect(result.analysis).toMatchObject({ volume: 796, mixedWeights: true })
  expect(result.recommendation).toMatchObject({ kind: 'reps', proposed: { workGoals: [{ weight: 29, reps: 8 }, { weight: 34, reps: 10 }, { weight: 35, reps: 9 }] } })
  expect(result.canAutoApply).toBe(false)
  expect(result.performance.percent).toBeNull()
})

it('M12–M15 · разгрузка, отсутствие истории, динамика и несовместимые единицы',()=>{
  const result=sample(kg,[12,12,12],undefined,{light:true})
  expect(forecastProgression(result.session,result.exercise).recommendation.kind).toBe('hold')
  const history=sample(kg,[8,9,10],undefined,{at:at-10000})
  const improved=sample(kg,[9,10,11])
  const flat=sample(kg,[8,9,10])
  const regressed=sample(kg,[7,8,9])
  const pounds=sample({...kg,unit:'lb'} as Prescription,[8,9,10],undefined,{at:at-10000})
  expect(comparePerformance(improved.session,improved.exercise,[])).toBeUndefined()
  expect(comparePerformance(improved.session,improved.exercise,[pounds.session])).toBeUndefined()
  expect(comparePerformance(improved.session,improved.exercise,[history.session])).toEqual({previous:27,delta:3,record:true})
  expect(comparePerformance(flat.session,flat.exercise,[history.session])).toEqual({previous:27,delta:0,record:false})
  expect(comparePerformance(regressed.session,regressed.exercise,[history.session])).toEqual({previous:27,delta:-3,record:false})
})

it('M16 · новая строка отражается в факте и блокирует автошаг',()=>{
  const {session,exercise}=sample(kg,[12,12,12])
  exercise.sets.push({...exercise.sets[0]!,id:'extra',actual:{...exercise.sets[0]!.actual!,reps:19}})
  expect(exercisePerformance(exercise)).toMatchObject({plan:24,actual:36,total:55,recorded:4})
  exercise.sets.splice(1,1)
  expect(forecastProgression(session,exercise)).toMatchObject({ recommendation: { kind: 'reps', proposed: { weight: 37.125, reps: [12,12,12] } }, canAutoApply: false })
})

it.each([[4,1],[8,2],[12,0]] as const)('M17 · %i недель и независимая валидация истории', (weeks,kind)=>{
  const data=validateBackup(fixture(weeks,'light',kind)).data
  const logs=data.sessions!
  let sets=0, summaries=0
  for(const session of logs) for(const exercise of session.exercises) {
    const performance=exercisePerformance(exercise)
    const result=forecastProgression(session,exercise)
    const expected=exercise.sets.filter(s=>s.kind==='work' && s.status==='done').reduce((sum,s)=>sum+(exercise.base.kind==='timed'?s.actual?.seconds??0:s.actual?.reps??0),0)
    expect(performance.total).toBe(expected)
    const values=[performance.plan,performance.actual,performance.total,performance.liveTotal,result.recommendation.proposed.weight,result.recommendation.proposed.seconds,...(result.recommendation.proposed.reps??[])].filter(v=>v!==undefined)
    expect(values.every(v=>Number.isFinite(v) && v>=0)).toBe(true)
    if(session.week?.type==='light') expect(result.canAutoApply).toBe(false)
    sets+=exercise.sets.length
    summaries++
  }
  expect(new Set(logs.map(s=>s.id)).size).toBe(logs.length)
  console.log('LONG_RUN',JSON.stringify({weeks, sessions:logs.length,summaries,sets}))
})
