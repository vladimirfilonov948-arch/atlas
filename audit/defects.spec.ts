import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { appendFileSync, mkdirSync } from 'node:fs'
import { fixture, at, program, longExercise } from './fixture'

const root = process.env.ATLAS_AUDIT_EVIDENCE ?? 'audit-results/evidence'
mkdirSync(root, { recursive:true })
function result(id:string, values:object) {
  appendFileSync(root+'/defects.jsonl', JSON.stringify({id,...values})+'\n')
}
async function seed(page:Page, theme:'light'|'dark'='light'){
  await page.setViewportSize({width:390,height:844})
  await page.clock.setFixedTime(at)
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({name:'audit.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(fixture(4,theme,1)))})
  await page.getByRole('dialog').getByRole('button',{name:'Заменить данные'}).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
}

test('XT-01 · браузерная кнопка Назад защищает черновик параметров занятия',async({page})=>{
  await seed(page)
  async function edit() {
    await page.locator('a[href="/"]:visible').first().click()
    const current=page.getByRole('region',{name:'Сегодняшняя тренировка'})
    await current.getByLabel('Действия с тренировкой').click()
    await current.getByRole('button',{name:'Изменить занятие'}).click()
    await page.getByText('Состав этого занятия',{exact:true}).click()
    await page.getByRole('button',{name:'Параметры · '+longExercise,exact:true}).click()
    return page.getByRole('dialog',{name:longExercise,exact:true})
  }
  const dialog=await edit()
  const weight=dialog.getByLabel('Базовый рабочий вес',{exact:true})
  const before=await weight.inputValue()
  await weight.fill('44.375')
  await expect(weight).toHaveValue('44.375')
  await page.goBack()
  const confirmation=page.getByRole('dialog',{name:/без сохранения|Покинуть редактор/i})
  const blocked=await confirmation.waitFor({state:'visible', timeout:3000}).then(() => true, () => false)
  result('XT-01',{initial:before, entered:'44.375', path:new URL(page.url()).pathname,confirm:blocked})
  if(!blocked) {
    await page.goto('/settings')
    const reopened=await edit()
    const restored=reopened.getByLabel('Базовый рабочий вес',{exact:true})
    result('XT-01-reopen',{observed:await restored.inputValue()})
    await restored.scrollIntoViewIfNeeded()
    await page.screenshot({path:root+'/Потеря черновика параметров занятия по кнопке Назад.png'})
  }
  expect(blocked).toBe(true)
  await confirmation.getByRole('button',{name:'Остаться (Отмена)',exact:true}).click()
  await expect(weight).toHaveValue('44.375')
})

test('XT-02 · запись веса защищена при переходе к обхватам',async({page})=>{
  await seed(page,'dark')
  await page.goto('/measurements')
  await page.getByRole('button',{name:'Записать вес',exact:true}).click()
  const weight=page.locator('form.insight-form input[name=weight]')
  const initial=await weight.inputValue()
  await weight.fill('79.625')
  await page.getByRole('button',{name:'Добавить замеры тела',exact:true}).click()
  const shown=await page.getByRole('dialog',{name:/без сохранения/}).isVisible()
  if(!shown) {
    await page.getByRole('button',{name:'Записать вес',exact:true}).click()
    const actual=await weight.inputValue()
    result('XT-02',{initial,entered:'79.625',after:actual,confirm:shown})
    await weight.scrollIntoViewIfNeeded()
    await page.screenshot({path:root+'/Потеря введённого веса при переходе к обхватам.png'})
  }
  if(shown) result('XT-02',{initial,entered:'79.625',confirm:shown})
  expect(shown).toBe(true)
})

test('XT-03 · меню тренировки соблюдает размеры цели касания',async({page})=>{
  await seed(page)
  await page.setViewportSize({width:320,height:760})
  await page.goto('/')
  const menu=page.getByLabel('Действия с тренировкой').first()
  await menu.scrollIntoViewIfNeeded()
  const bounds=(await menu.boundingBox())!
  await menu.click()
  const option=page.getByRole('button',{name:'Изменить занятие',exact:true})
  const item=(await option.boundingBox())!
  result('XT-03',{trigger:{w:bounds.width,h:bounds.height},item:{w:item.width,h:item.height}})
  if(bounds.width<44 || bounds.height<44 || item.height<44)
    await page.screenshot({path:root+'/Малые зоны нажатия меню тренировки в ассистенте.png'})
  await page.screenshot({path:root+'/XT-03.png',animations:'disabled'})
  expect(Math.min(bounds.width,bounds.height,item.height)).toBeGreaterThanOrEqual(44)
})

test('XT-04 · переключатели библиотеки соблюдают высоту цели касания',async({page})=>{
  await seed(page,'dark')
  await page.setViewportSize({width:320,height:760})
  await page.goto('/workouts')
  await page.getByRole('button',{name:'Упражнения',exact:true}).click()
  const first=page.getByRole('button',{name:'Каталог АТЛАСА',exact:true})
  await first.scrollIntoViewIfNeeded()
  const bounds=(await first.boundingBox())!
  const own=(await page.getByRole('button',{name:'Мои упражнения',exact:true}).boundingBox())!
  result('XT-04',{catalog:{w:bounds.width,h:bounds.height},own:{w:own.width,h:own.height}})
  if(bounds.height<44 || own.height<44)
    await page.screenshot({path:root+'/Малые зоны нажатия переключателей библиотеки.png'})
  await page.screenshot({path:root+'/XT-04.png',animations:'disabled'})
  expect(Math.min(bounds.height,own.height)).toBeGreaterThanOrEqual(44)
})

test('XT-05 · кнопки шага в параметрах шаблона помечают форму изменённой',async({page})=>{
  await seed(page)
  await page.goto('/workouts')
  const card=page.getByRole('article',{name:program.name,exact:true})
  await card.getByRole('button',{name:'Редактировать',exact:true}).click()
  const editor=page.getByRole('region',{name:'Редактировать шаблон'})
  await editor.getByRole('listitem').filter({hasText:longExercise}).getByRole('button',{name:'Параметры',exact:true}).click()
  const numeric=editor.getByLabel('Базовый рабочий вес',{exact:true})
  const initial=await numeric.inputValue()
  await editor.getByRole('button',{name:'Увеличить: Базовый рабочий вес',exact:true}).click()
  const changed=await numeric.inputValue()
  await expect(numeric).not.toHaveValue(initial)
  await editor.getByRole('button',{name:'Отмена',exact:true}).filter({visible:true}).click()
  const confirm=await page.getByRole('dialog',{name:'Уйти без сохранения?'}).isVisible()
  result('XT-05',{initial,changed,confirm})
  if(!confirm) {
    await editor.getByRole('listitem').filter({hasText:longExercise}).getByRole('button',{name:'Параметры',exact:true}).click()
    result('XT-05-reopen',{observed:await numeric.inputValue()})
    await numeric.scrollIntoViewIfNeeded()
    await page.screenshot({path:root+'/Сброс веса после кнопки плюс без предупреждения.png'})
  }
  expect(confirm).toBe(true)
})
