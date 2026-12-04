import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

type Scenario = {
  id: string; exercise: string; mode: string; initial?: number[]; first?: number[]; warmup?: number
  timed?: boolean; assisted?: boolean; max?: number; facts: number[][]; chosen: number[][]; weights?: number[][]
}
const scenarios: Scenario[] = [
  { id:'double', exercise:'Жим штанги лёжа', mode:'Двойная', initial:[75,75,75,75], first:[75,75,80,85], warmup:50,
    facts:[[10,11,10,8],[12,12,12,12],[6,9,10,10],[9,11,11,11],[10,12,12,12]],
    chosen:[[11,12,11,9],[8,8,8,8],[8,10,11,11],[10,12,12,12],[11,12,12,12]],
    weights:[[75,75,80,85],[77.5,77.5,82.5,87.5],[75,77.5,82.5,87.5],[75,77.5,82.5,87.5],[75,77.5,82.5,87.5]] },
  { id:'linear', exercise:'Подтягивания с отягощением', mode:'Линейная', initial:[50,50,50], first:[50,55,60],
    facts:[[8,8,8],[8,8,8],[8,8,8],[8,8,8],[8,8,8]], chosen:Array.from({length:5},()=>[8,8,8]),
    weights:[[52.5,57.5,62.5],[55,60,65],[57.5,62.5,67.5],[60,65,70],[62.5,67.5,72.5]] },
  { id:'timed', exercise:'Планка', mode:'Временная', timed:true,
    facts:[[27,30,41],[27,35,46],[32,40,51],[37,45,56],[42,50,61]],
    chosen:[[27,35,46],[32,40,51],[37,45,56],[42,50,61],[47,55,66]] },
  { id:'manual', exercise:'Подтягивания с противовесом', mode:'Ручная', initial:[20,20,20], assisted:true,
    facts:[[9,8,15],[10,9,11],[11,10,14],[12,11,12],[12,12,11]],
    chosen:[[9,8,12],[10,9,11],[11,10,12],[12,11,12],[12,12,11]],
    weights:[[20,20,20],[20,20,20],[20,20,20],[20,20,20],[20,20,20]] },
  { id:'body', exercise:'Отжимания', mode:'Двойная', max:20,
    facts:[[8,9,10]], chosen:[[9,10,11]] },
]
const click = (parent: Locator | Page, name: string) => parent.getByRole('button', {name, exact:true}).click({timeout:8000})
const format = (value: number) => String(value).replace('.',',')
for (const s of scenarios) test('Индивидуальные цели · ' + s.id, async ({ page }, info) => {
  test.setTimeout(150_000)
  await page.setViewportSize({ width: 390, height: 900 })
  const guide = page.getByRole('region',{name:'Тренировочный ассистент'})
  const result = page.locator('.result-goal')
  const title = 'ORACLE · ' + s.id
  let now = Date.now()
  await page.clock.setFixedTime(now)
  async function setWeight(weight: number) {
    await click(guide, 'Изменить фактический вес')
    await guide.getByLabel(/Фактический вес ·/).fill(String(weight))
    if (await guide.getByRole('checkbox',{name:/Только для этого подхода/}).count()) {
      await guide.getByRole('checkbox',{name:/Только для этого подхода/}).check()
    }
    await click(guide, 'Сохранить вес')
  }
  async function record(amount: number) {
    await click(guide,'Начать подход')
    now += (s.timed ? amount : 1) * 1000
    await page.clock.setFixedTime(now)
    await click(guide,'Закончить подход')
    if (s.timed) await click(guide,'Сохранить · '+amount+' с')
    else {
      await click(guide, 'Другое')
      await guide.getByLabel('Фактические повторения',{exact:true}).fill(String(amount))
      await click(guide,'Сохранить повторения')
    }
  }
  await page.goto('/workouts')
  await click(page,'Новый шаблон')
  const editor = page.getByRole('region',{name:'Новый шаблон'})
  await editor.getByLabel('Название шаблона').fill(title)
  await click(editor,'Добавить упражнение')
  const picker=page.getByRole('dialog',{name:'Добавить упражнение'})
  await picker.getByRole('searchbox').fill(s.exercise)
  await picker.getByRole('button',{name:new RegExp('^'+s.exercise+'(?: |$)')}).first().click()
  await click(picker,'Настроить выбранные (1)')
  const fields: [string, number][] = [['Рабочие подходы',s.facts[0]!.length],['Отдых между подходами, с',0]]
  if (s.timed) fields.push(['Длительность подхода, с',30])
  else fields.push(['Минимум повторений',8],['Максимум повторений',s.max??12])
  if(s.initial) fields.push([s.assisted?'Вес противовеса':'Базовый рабочий вес',s.initial[0]!])
  for (const [label,value] of fields) await editor.getByLabel(label,{exact:true}).fill(String(value))
  await editor.getByText('Расширенные настройки',{exact:true}).click()
  await editor.getByRole('combobox',{name:'Режим прогрессии'}).selectOption({label:s.mode})
  if(s.warmup) await editor.getByLabel('Разминочные подходы',{exact:true}).fill('1')
  if(s.timed) await editor.getByLabel('Шаг увеличения времени, с',{exact:true}).fill('5')
  await click(editor,'Добавить в программу')
  await click(editor,'Сохранить шаблон')
  await expect(page.getByText('Шаблон сохранён.')).toBeVisible()
  const program=page.getByRole('article',{name:title,exact:true})
  for(let i=0;i<=s.facts.length;i++) {
    if(i) {
      await page.reload()
      await page.goto('/workouts')
    }
    await click(program,'Начать тренировку')
    if(s.warmup) {
      await setWeight(s.warmup)
      await record(8)
    }
    const goals=i ? s.chosen[i-1]! : s.timed ? [30,30,30] : Array(s.facts[0]!.length).fill(8)
    const weights=i ? s.weights?.[i-1] : s.initial
    for(const [j,goal] of goals.entries()) {
      const rep = s.timed ? guide.getByRole('button',{name:'Изменить: Цель по времени'}) :
        guide.getByRole('group',{name:'Цель по повторениям'})
      await expect(rep).toContainText(goal+(s.timed?' с':' повт.'))
      if(weights) await expect(guide.getByRole('button',{name:'Изменить фактический вес'})).toContainText(format(weights[j]!)+' кг')
      if(!i && s.first && s.first[j]!==weights?.[j]) await setWeight(s.first[j]!)
      await record(s.facts[i]?.[j] ?? goal)
    }
    if(i===s.facts.length) break
    await click(guide,'Завершить упражнение')
    const forecast=guide.getByRole('region',{name:'Прогноз следующей цели'})
    await forecast.getByRole('button',{name:/^Следующая цель/}).click()
    if (s.timed || s.weights?.[i]?.some(kg=>kg!==s.weights?.[i]?.[0])) {
      for(const [index,goal] of s.chosen[i]!.entries()) {
        const row = forecast.getByRole('table').getByRole('row').nth(index+1)
        await expect(row.getByRole('cell').last()).toHaveText(String(goal)+(s.timed?' с':''))
        if (s.weights) await expect(row.getByRole('cell').first()).toContainText(format(s.weights[i]![index]!)+' кг')
      }
    } else {
      const list = s.chosen[i]!.join('/')
      await expect(forecast.locator('.guide-next-load')).toContainText(list)
    }
    if (!i) {
      if (s.warmup) {
        const row = await forecast.getByRole('table').getByRole('row').last().boundingBox()
        const warmup = await forecast.locator('.warmup-details').boundingBox()
        const toggle = await forecast.locator('.warmup-details > summary').boundingBox()
        expect(Math.round(warmup!.y - row!.y - row!.height)).toBe(8)
        expect(toggle!.height).toBeGreaterThanOrEqual(44)
      }
      await info.attach('Первая следующая цель', { body: await forecast.screenshot(), contentType: 'image/png' })
    }
    await click(guide,'Завершить тренировку')
    await result.locator('summary').first().click()
    await click(result,s.id==='manual'?'Перенести факт':'Принять')
    await click(page.getByRole('dialog'),'Подтвердить')
    await expect(result.getByText('Принято.',{exact:true})).toBeVisible()
  }
})
