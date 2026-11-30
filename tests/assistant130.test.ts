import {expect,it} from 'vitest'
import {plan} from './training-fixtures'
import {template,press,plank} from './session-fixtures'
import {dayNumber,dayString} from '../src/domain/dates'
import {alignFutureWeeks,cycleWeeks,weekOnDate} from '../src/domain/training'
import {createBackup, validateBackup} from '../src/data/backup'
import {AtlasDatabase} from '../src/data/database'
import {AtlasRepository} from '../src/data/repository'
import {createSession,updateSet} from '../src/domain/sessions'
import {addSessionSet,gentleLoad,removePendingSet,restoreGentle} from '../src/domain/sessionChanges'
import {parseWorkoutSession} from '../src/domain/sessionValidation'
import {parsePrescription} from '../src/domain/workouts'
import {macroEnergy,parseCalories,nutritionLogSummary} from '../src/domain/wellness'
import {readTempo} from '../src/domain/trainingMethods'

it.each(Array.from({length:7},(_,i)=>i))('8 недель от даты старта, смещение %i',offset=>{
  for (const start of ['2024-02-23','2025-12-26']) {
    const first=dayNumber(start)+offset
    const cycle={...plan,id:'a',weekMode:'start' as const,start:dayString(first),end:dayString(first+55),overrides:{[dayString(first+7)]:'light' as const}}
    const weeks=cycleWeeks(cycle)
    expect(weeks).toHaveLength(8)
    for (let i=0;i<56;i++) expect(weekOnDate(cycle,dayString(first+i))?.number).toBe(1+Math.floor(i/7))
    expect(weeks[1]).toMatchObject({manual:true,type:'light'})
    expect(validateBackup(createBackup({cycles:[cycle],settings:{}})).data.cycles?.[0]?.weeks).toEqual(weeks)
  }
})
it('сохраняет исторические недели при импорте и явном переходе',()=>{
  const legacy={...plan,id:'old',overrides:{'2024-03-04':'light' as const}}
  const original=validateBackup(createBackup({settings:{},cycles:[legacy]})).data.cycles![0]!
  const next=alignFutureWeeks(original,'2024-03-07')
  for(let d=dayNumber(plan.start);d<=dayNumber('2024-03-07');d++) {
    const date=dayString(d)
    expect(weekOnDate(next,date)?.type).toBe(weekOnDate(legacy,date)?.type)
    expect(weekOnDate(next,date)?.number).toBe(weekOnDate(legacy,date)?.number)
  }
  expect(validateBackup(createBackup({settings:{},cycles:[next]})).data.cycles![0]!.weeks).toEqual(cycleWeeks(next))
})
it('отмена добавленного подхода по ID защищает ввод и факт',()=>{
  let seq=0
  const s=createSession(template,[press,plank],[],10000,()=>String(++seq),[],true)
  const eid=s.exercises[0]!.id
  const added=addSessionSet(addSessionSet(s,eid,'work','extra'),eid,'warmup','warm')
  const changed=removePendingSet(added,eid,'extra',false,11000)
  expect(changed.exercises[0]!.sets.map(x=>x.id)).toContain('warm')
  expect(changed.exercises[0]!.sets.map(x=>x.id)).not.toContain('extra')
  const typing=updateSet(added,eid,'extra',v=>({...v,draft:{...v.draft,weight:'16,'}}))
  expect(removePendingSet(typing,eid,'extra',false,11000)).toBe(typing)
  const done=updateSet(added,eid,'extra',v=>({...v,status:'done'}))
  expect(removePendingSet(done,eid,'extra',false,11000)).toBe(done)
  const reduced=parseWorkoutSession(gentleLoad(s,{sets:1,percent:10,rest:30}))
  const first=reduced.exercises[0]!.sets[0]!
  const logged=updateSet(reduced,eid,first.id,v=>({...v,status:'done',actual:{reps:7,weight:12,pain:false,notes:''},endedAt:11000}))
  const restored=restoreGentle(logged)
  expect(restored.exercises[0]!.sets).toHaveLength(s.exercises[0]!.sets.length)
  expect(restored.exercises[0]!.sets[0]!.actual?.weight).toBe(12)
})
it('темп изменяет плановую длительность и сохраняет выбранный вес',()=>{
  expect(parsePrescription({...press.prescription,tempo:'3-1-2-0',method:'growth'})).toMatchObject({secondsPerRep:6,baseWeight:20,method:'growth'})
  expect(readTempo('2-0-X-0',3.5).secondsPerRep).toBe(3.5)
  expect(()=>readTempo('X-0-1-0',3)).toThrow()
})
it('частичные БЖУ и калории проходят сохранение, исправление, отмену и JSON',async()=>{
  const db=new AtlasDatabase('intake130')
  try {
    const repo=new AtlasRepository(db), date='2024-05-06'
    const first=parseCalories({date,protein:0,complete:false})
    await repo.saveCalories(first,'set')
    await repo.saveCalories({date,kcal:1600,complete:false},'set')
    await repo.saveCalories({date,protein:50,complete:true},'add')
    const row=(await repo.getWellness()).caloriesLog[0]!
    expect(row).toEqual({date,protein:50,kcal:1600,complete:true})
    expect(macroEnergy(row)).toBeUndefined()
    expect(macroEnergy({...row,fat:10,carbs:0})).toBe(290)
    await repo.replaceIntake(date,row,first)
    await expect(repo.replaceIntake(date,row)).rejects.toThrow()
    const backup=validateBackup(await repo.exportBackup())
    expect(backup.version).toBe(13)
    expect(backup.data.caloriesLog).toEqual([first])
    expect(nutritionLogSummary([first],'2024-05-10',()=>1800)).toBeUndefined()
  } finally {await db.delete()}
})
it('отклоняет несогласованную дату перехода в резервной копии',()=>{
  const backup=createBackup({settings:{},cycles:[{...plan,id:'old',overrides:{}}]})
  Object.assign(backup.data.cycles![0]!,{alignedFrom:plan.start,weekMode:'calendar'})
  expect(()=>validateBackup(backup)).toThrow()
})
