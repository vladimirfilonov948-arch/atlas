import { test, expect } from '@playwright/test'
import { appendFileSync, mkdirSync } from 'node:fs'
import { createBackup } from '../src/data/backup'
import { fixture, at, program, exercises } from './fixture'

const root = process.env.ATLAS_AUDIT_EVIDENCE ?? 'audit-results/evidence'
mkdirSync(root, { recursive: true })

test('своя программа с пятью видами нагрузки, фактом, офлайном и историей', async ({page,context})=>{
  test.setTimeout(150_000)
  await page.setViewportSize({width:390,height:844})
  await page.clock.setFixedTime(at)
  const data=fixture(4,'dark',1).data
  const working={...program, id:'live-audit-workout', name:'Сплит внешняя нагрузка, противовес и изометрия',
    items:program.items.map((row,index)=>({ ...row, prescription:{...row.prescription,workSets:index===0?2:1,warmupSets:0} }))}
  delete working.stages
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({name:'stress.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(createBackup({...data, cycles: [], planned: [], templates:[program,working]})))})
  await page.getByRole('dialog').getByRole('button',{name:'Заменить данные'}).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await expect(page.getByText('Готов к работе без интернета',{exact:true})).toBeVisible()
  await page.goto('/workouts')
  const card=page.getByRole('article',{name:working.name,exact:true})
  await card.getByRole('button',{name:'Начать тренировку',exact:true}).click()
  const guide=page.getByRole('region',{name:'Тренировочный ассистент'})
  const rest = guide.getByRole('region', { name: 'Таймер отдыха' })
  const rows=[]
  let elapsed=0
  for(const [index, exercise] of exercises.entries()) {
    await expect(guide.getByRole('heading',{name:'Изменить план · '+exercise.name,exact:true})).toBeVisible()
    if(index===0) {
      await guide.getByRole('button',{name:'Количество подходов',exact:true}).click()
      await guide.getByRole('button',{name:'Добавить: Рабочие'}).click()
      await expect(guide.getByRole('list',{name:'Подходы'}).locator('li')).toHaveCount(3)
      await guide.getByRole('button',{name:'Уменьшить: Рабочие'}).click()
      await expect(guide.getByRole('list',{name:'Подходы'}).locator('li')).toHaveCount(2)
      await guide.getByRole('button',{name:'Количество подходов',exact:true}).click()
      await guide.getByRole('button',{name:'Изменить рабочий вес',exact:true}).click()
      await guide.getByLabel(/Рабочий вес ·/).fill('38.375')
      await guide.getByRole('button',{name:'Сохранить вес'}).click()
    }
    const count=index===0?2:1
    for(let n=0;n<count;n++){
      await guide.getByRole('button',{name:'Начать подход',exact:true}).click()
      elapsed+=index===4?81000:11000
      await page.clock.setFixedTime(at+elapsed)
      if(index===0&&n===0){
        await expect(guide.getByRole('button',{name:'Закончить подход',exact:true})).toBeEnabled()
        await context.setOffline(true)
        await page.reload()
        await expect(guide.getByRole('button',{name:'Закончить подход',exact:true})).toBeVisible()
      }
      await guide.getByRole('button',{name:'Закончить подход',exact:true}).click()
      if(exercise.prescription.kind==='timed'){
        await guide.getByRole('button',{name:/^Сохранить · /}).click()
        rows.push({kind:exercise.prescription.kind,actual:'81 с'})
      } else {
        const reps=[11,6,9,15][index]!+n
        await guide.getByRole('button',{name:'Другое',exact:true}).click()
        await guide.getByLabel('Фактические повторения',{exact:true}).fill(String(reps))
        await guide.getByRole('button',{name:'Сохранить повторения'}).click()
        rows.push({kind:exercise.prescription.kind,actual:reps})
      }
      if(index===0&&n===0){
        await expect(rest.getByRole('button',{name:'Пропустить отдых'})).toBeEnabled()
        await page.reload()
        await expect(rest).toBeVisible()
        await guide.getByRole('button',{name:'Управление подходом 1',exact:true}).click()
        const correction=guide.getByRole('region',{name:'Исправление подхода'})
        await correction.getByLabel('Фактические повторения').fill('12')
        await correction.getByRole('button',{name:'Сохранить результат'}).click()
        await guide.getByText('Записанные подходы',{exact:true}).click()
        await expect(guide.locator('.fact-row:visible')).toContainText('12')
        rows.at(-1)!.actual=12
        await guide.getByRole('button',{name:'Пропустить отдых'}).click()
      }
    }
    await expect(guide.getByRole('region',{name:'Результат упражнения',exact:true})).toBeVisible()
    if(index<exercises.length-1) await guide.getByRole('button',{name:/^Следующее упражнение/}).click()
  }
  await guide.getByRole('button',{name:'Завершить тренировку',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Итоги тренировки',exact:true})).toBeVisible()
  const url=page.url()
  await page.reload()
  await expect(page.getByRole('heading',{name:'Итоги тренировки',exact:true})).toBeVisible()
  await page.goto('/workouts?view=history')
  await expect(page.getByRole('article',{name:working.name,exact:true}).getByRole('link',{name:'Открыть итоги'})).toHaveAttribute('href',new URL(url).pathname)
  await page.goto('/analytics')
  await expect(page.getByRole('heading',{name:'Аналитика',exact:true})).toBeVisible()
  appendFileSync(root + '/stress.jsonl', JSON.stringify({case:'пять типов нагрузки',width:390,theme:'dark',offline:true,rows,history:true,analytics:true})+'\n')
})
