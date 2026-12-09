import {dayNumber,dayString} from '../../src/domain/dates'
import {createSession,finishSession} from '../../src/domain/sessions'
import {test,expect} from '@playwright/test'
import {mkdirSync} from 'node:fs'
import {createBackup} from '../../src/data/backup'
import {wellnessDefaults} from '../../src/domain/wellness'
import {press,plank,template} from '../session-fixtures'
import {profile,plan} from '../training-fixtures'

for(const width of [320,375,390,430,768,1024,1280,1440,1920]) for(const theme of ['dark','light'] as const) {
 test('композиция экранов '+width+' '+theme,async({page})=>{
  test.setTimeout(120000)
  await page.setViewportSize({width,height:width===390?844:1000})
  const date='2026-11-29', now=new Date(date+'T12:00:00')
  await page.clock.setFixedTime(now)
  const prescription={...press.prescription,workSets:2,warmupSets:0}
  const exercise={...press,prescription}
  const program={...template,items:template.items.map((i,index)=>({...i,prescription:index===0?prescription:{...i.prescription,workSets:1}}))}
  let id=0
  const cycle={...plan,id:'cycle',start:'2026-11-16',end:'2027-01-10',weekMode:'start' as const,overrides:{}}
  const sessions=[6,3].map((days,index)=>{
    const at=now.getTime()-days*86400000
    const draft=createSession(program,[exercise,plank],[cycle],at,()=>String(++id),[],true,dayString(dayNumber(date)-days))
    for(const set of draft.exercises[0]!.sets) Object.assign(set,{status:'done',actual:{weight:set.target.weight??20,reps:7+index,pain:false,notes:''},endedAt:at+10000})
    return finishSession(draft,at+180000)
  })
  const sample=createBackup({settings:{theme},profile,cycles:[cycle],sessions,measurements:[80,80.3,80.1,80.45].map((value,i)=>({id:'weight'+i,value,metric:'weight',date:dayString(dayNumber(date)-9+i*2),createdAt:now.getTime()-100000,notes:''})),
    exercises:[exercise,plank],templates:[program],wellness:{...wellnessDefaults,calories:true,water:true,helpSeen:['/','/calendar','/dashboard','/nutrition','/workouts','/analytics','/settings','/measurements']},
    planned:[date,'2026-12-01'].map((d,i)=>({id:'plan'+i,templateId:program.id,cycleId:'cycle',date:d,status:'planned',source:'manual',manual:true})),
    caloriesLog:[{date,kcal:1650,protein:95,fat:52,carbs:182,complete:false}],waterLog:[{id:'glass',date,ml:750,createdAt:now.getTime()}]})
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({name:'visual.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(sample))})
  await page.getByRole('dialog').getByRole('button',{name:'Заменить данные'}).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  async function shot(name:string){
    await page.evaluate(async()=>{await document.fonts.ready;window.scrollTo(0,0)})
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width)
    if(process.env.ATLAS_SCREENSHOTS){mkdirSync(process.env.ATLAS_SCREENSHOTS,{recursive:true});await page.screenshot({path:process.env.ATLAS_SCREENSHOTS+'/'+name+'-'+width+'-'+theme+'.png',animations:'disabled',fullPage:true})}
  }
  for(const [route,name,selector] of [['/nutrition','nutrition','.intake-metric'],['/dashboard','dashboard','main section'],['/calendar','calendar','.calendar-day'],['/analytics','analytics','main section'],['/measurements','measure','main section'],['/settings','settings','main section']]){
   await page.goto(route!);await page.locator(selector!).first().waitFor();await shot(name!)
  }
  if (width === 1440) {
    await page.goto('/calendar')
    await page.getByRole('button',{name:'Настроить карточки'}).click()
    const food = page.locator('[data-widget="nutrition"]')
    await food.locator('[data-widget-grip]').click()
    await food.getByRole('button',{name:'Влево'}).click()
    await expect(food).toHaveAttribute('data-column','1')
    const grip = food.locator('[data-widget-grip]')
    await grip.click()
    await grip.scrollIntoViewIfNeeded()
    const a = (await grip.boundingBox())!
    const cycle = (await page.locator('[data-widget="cycles"]').boundingBox())!
    const x = cycle.x + cycle.width/2
    await page.mouse.move(a.x+25,a.y+20)
    await page.mouse.down()
    await page.mouse.move(x,Math.min(900,Math.max(90,cycle.y+cycle.height+8)),{steps:10})
    await page.mouse.up()
    await expect(food).toHaveAttribute('data-column','2')
    await page.getByRole('button',{name:'Готово',exact:true}).click()
    await page.reload()
    await expect(food).toHaveAttribute('data-column','2')
    await shot('calendar-food-right')
  }
  await page.goto('/workouts')
  await page.getByRole('article',{name:program.name,exact:true}).getByRole('button',{name:'Редактировать'}).click()
  await shot('template')
  if (width === 1440) {
    const stage = page.locator('.template-stages .workout-stage').first()
    const position = () => stage.evaluate(element => element.getBoundingClientRect().top + window.scrollY)
    const before = await position()
    await page.getByText('Параметры программы', {exact:true}).click()
    await page.locator('.template-settings > details > summary').click()
    await expect(page.getByLabel('Заметки к шаблону')).toBeVisible()
    expect(await position()).toBe(before)
    await shot('template-settings-open')
  }
  await page.getByRole('button',{name:'Добавить упражнение',exact:true}).click()
  const picker=page.getByRole('dialog',{name:'Добавить упражнение'})
  await shot('picker')
  await picker.getByRole('searchbox').fill('bench press')
  await picker.getByRole('button',{name:/Жим штанги лёжа/}).click()
  await picker.getByRole('button',{name:'Настроить выбранные (1)'}).click()
  await page.getByLabel('Базовый рабочий вес',{exact:true}).waitFor();await shot('prescription')
  await page.goto('/')
  await page.getByRole('button',{name:'Следующая',exact:true}).click();await shot('assistant-next')
  await page.getByRole('button',{name:'Текущая',exact:true}).click();await shot('assistant')
  await page.getByRole('button',{name:'Начать тренировку',exact:true}).click()
  const guide=page.getByRole('region',{name:'Тренировочный ассистент'})
  const action=(label:string)=>guide.getByRole('button',{name:label,exact:true})
  await action('Начать подход').waitFor();await shot('ready')
  await action('Количество подходов').click();await shot('set-options');await action('Количество подходов').click()
  if (width === 320) {
    await action('Количество подходов').click()
    for (let i = 0; i < 14; i++) await action('Добавить: Рабочие').click()
    await expect(guide.locator('.guide-sets li')).toHaveCount(16)
    const strip = guide.locator('.set-strip')
    expect(await strip.evaluate(el => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    await shot('wrapped-sets')
    for (let i = 0; i < 14; i++) await action('Уменьшить: Рабочие').click()
    await action('Количество подходов').click()
  }
  await action('Начать подход').click()
  await page.clock.setFixedTime(now.getTime()+18000)
  await action('Закончить подход').waitFor();await expect(guide.locator('.guide-hero strong')).toHaveText('0:18');await shot('running')
  await action('Отменить подход').click();await action('Начать подход').click()
  await action('Закончить подход').click();await action('9 повторений').waitFor();await shot('reps')
  await action('9 повторений').click();await action('Пропустить отдых').waitFor();await shot('rest')
  await action('Управление подходом 1').click()
  await guide.getByLabel('Фактические повторения').fill('10')
  await shot('correct-rest')
  await action('Сохранить результат').click()
  await guide.getByText('Записанные подходы', { exact: true }).click()
  await expect(guide.locator('.fact-row:visible')).toContainText('10')
  await action('Пропустить отдых').waitFor()
  await guide.locator('.fact-row:visible').click()
  await guide.getByLabel('Фактические повторения').fill('11')
  await action('Отмена').click()
  await expect(guide.locator('.fact-row:visible')).toContainText('10')
  await action('Пропустить отдых').click();await action('Начать подход').click();await action('Закончить подход').click()
  await action('8 повторений').click();await expect(guide.getByRole('region', { name: 'Результат упражнения', exact: true })).toBeVisible()
  await action('Следующее упражнение · Планка').waitFor();await shot('exercise-result')
  await action('Следующее упражнение · Планка').click();await action('Начать подход').click()
  await page.clock.setFixedTime(now.getTime()+48000);await action('Закончить подход').click()
  await guide.getByRole('button',{name:/Сохранить ·/}).click();await expect(guide.getByRole('region', { name: 'Результат упражнения', exact: true })).toBeVisible();await action('Завершить тренировку').click()
  await expect(page.getByRole('heading',{name:'Итоги тренировки',exact:true})).toBeVisible();await shot('result')
 })
}
