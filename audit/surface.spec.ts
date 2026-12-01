import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { appendFileSync, mkdirSync } from 'node:fs'
import { validateBackup } from '../src/data/backup'
import { fixture, at, program, exercises } from './fixture'

const root = process.env.ATLAS_AUDIT_EVIDENCE ?? 'audit-results/evidence'
mkdirSync(root, { recursive: true })
const record = (value: object) => appendFileSync(root+'/surface.jsonl', JSON.stringify(value)+'\n')
const captured = new Set<string>()

async function settle(page: Page) {
  await page.locator('main h1').first().waitFor({ timeout: 6000 })
  await page.evaluate(async () => { await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))) })
}
async function inspect(page: Page, route: string, state: string, width: number, theme: string, profile: string) {
  const snapshot = await page.evaluate(() => {
    const visible = (el: Element) => (el as HTMLElement).checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    const label = (el: Element) => (el.getAttribute('aria-label') || el.textContent || (el as HTMLInputElement).name || '').trim().replace(/\s+/g,' ').slice(0,125)
    const main = document.querySelector('main')!
    const controls = [...main.querySelectorAll('button, summary, a.data-button, input:not([type=hidden]), select')].filter(visible)
    const short = controls.flatMap(el => {
      const box = el.getBoundingClientRect()
      if (el.matches('button, summary, a.data-button') && (box.height < 43 || box.width < 43) && box.width > 0) return [{
        label:label(el), w:Math.round(box.width*10)/10, h:Math.round(box.height*10)/10, cls:el.getAttribute('class')??'', tag:el.tagName,
      }]
      return []
    })
    const overflow = [...main.querySelectorAll('article, section, form, div, button, summary, h2, h3, p, label')].filter(visible).flatMap(el => {
      const node = el as HTMLElement, box = node.getBoundingClientRect()
      if (box.width < 1) return []
      const clipped = node.scrollWidth - node.clientWidth > 3 && ['hidden','clip','visible'].includes(getComputedStyle(el).overflowX)
      if (box.right > innerWidth+2 || box.left < -2 || clipped) return [{
        label:label(el), cls:el.getAttribute('class')??'', tag:el.tagName, left:Math.round(box.left), right:Math.round(box.right),
        width:node.clientWidth, scroll:node.scrollWidth, overflowX:getComputedStyle(el).overflowX,
      }]
      return []
    }).sort((a,b)=>(b.scroll-b.width)-(a.scroll-a.width))
    const cards = [...main.querySelectorAll('[data-widget] > *')].filter(visible).map(el=>{
      const rect=el.getBoundingClientRect()
      return { widget:el.parentElement!.getAttribute('data-widget'), x:Math.round(rect.left), y:Math.round(rect.top), w:Math.round(rect.width), h:Math.round(rect.height) }
    })
    return { viewport: innerWidth, document: document.documentElement.scrollWidth,
      controls: controls.length, short:short.slice(0,55), overflow:overflow.slice(0,15), cards,
      headings: [...main.querySelectorAll('h1,h2,h3')].filter(visible).map(label).slice(0,35),
      expanded:[...main.querySelectorAll('details[open] > summary')].filter(visible).map(label).slice(0,65),
      dialogs:[...document.querySelectorAll('dialog[open]')].map(label),
      alerts:[...main.querySelectorAll('[role=alert]')].filter(visible).map(label),
    }
  })
  record({profile,route,state,width,theme,...snapshot})
  if (snapshot.document > width+2 && !captured.has(route+'-overflow')) {
    captured.add(route+'-overflow')
    await page.evaluate(() => window.scrollTo(0,0))
    await page.screenshot({path:root+'/overflow-'+route.replace(/[^\w]+/g,'-')+'.png', animations:'disabled'})
  }
}

async function unfold(page: Page) {
  return page.evaluate(() => {
    let count = 0
    for (let depth=0;depth<6;depth++) {
      const next = [...document.querySelectorAll('main details:not([open]) > summary')].filter(e => (e as HTMLElement).checkVisibility())
      if (!next.length || count > 110) break
      for (const summary of next) { (summary as HTMLElement).click(); count++ }
    }
    return count
  })
}

async function importFixture(page: Page, data: ReturnType<typeof fixture>) {
  validateBackup(data)
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({ name:'extreme-synthetic.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify(data)) })
  await page.getByRole('dialog').getByRole('button',{name:'Заменить данные'}).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
}

const basics = ['/', '/dashboard', '/calendar', '/workouts', '/workouts?view=history', '/nutrition', '/measurements', '/analytics', '/settings', '/start', '/несуществующий-раздел']

for (const theme of ['light','dark'] as const) test('заполненный профиль и раскрытия · '+theme, async ({page})=>{
  test.setTimeout(360_000)
  await page.clock.setFixedTime(at)
  const data = fixture(12,theme,0)
  await importFixture(page,data)
  const latest = data.data.sessions!.at(-1)!
  const routes = [...basics,'/workouts/session/'+latest.id,
    '/workouts/progression/'+program.id+'/'+program.items[0]!.id,
    '/workouts/session/missing','/workouts/progression/'+program.id+'/missing']
  for (const width of [320,375,390,430,768,1024,1280,1440,1920]) {
    await page.setViewportSize({width,height:width<600?844:1000})
    for (const route of routes) {
      try {
        await page.goto(route)
        await settle(page)
        if (route === '/calendar') await page.locator('.calendar-day[aria-current=date]').waitFor()
        await inspect(page,route,'обычный экран',width,theme,'12 недель')
        const disclosures = await unfold(page)
        if (disclosures) await inspect(page,route,'доступные раскрытия ('+disclosures+')',width,theme,'12 недель')
        if (route === '/workouts' && [320,390,1440].includes(width)) {
          for (const tab of ['Готовые программы','Упражнения','История']) {
            const button = page.getByRole('button',{name:tab,exact:true}).first()
            if (!await button.isVisible()) continue
            await button.click({timeout:2000})
            await unfold(page)
            await inspect(page,route,'вкладка '+tab,width,theme,'12 недель')
          }
        }
      } catch (error) { record({profile:'12 недель',route,state:'блок проверки',width,theme,error:String(error).slice(0,220)}) }
    }
  }
})

test('пустой профиль и два других независимых профиля',async ({page, browser})=>{
  await page.clock.setFixedTime(at)
  await page.setViewportSize({width:390,height:844})
  for (const route of basics) {
    await page.goto(route)
    await settle(page)
    await unfold(page)
    await inspect(page,route,'пустая база',390,'light','пустой профиль')
  }
  for(const [weeks,index] of [[4,1],[8,2]] as const) {
    const context=await browser.newContext({baseURL:'http://127.0.0.1:4183',viewport:{width:390,height:844}})
    const isolated=await context.newPage()
    await isolated.clock.setFixedTime(at)
    const data=fixture(weeks,'dark',index)
    await importFixture(isolated,data)
    for(const route of ['/dashboard','/calendar','/workouts','/nutrition','/analytics','/measurements']) {
      await isolated.goto(route)
      await settle(isolated)
      await unfold(isolated)
      await inspect(isolated,route,'раскрытия',390,'dark',weeks+' недель')
    }
    record({profile:weeks+' недель', state:'импорт', sessions:data.data.sessions?.length, exercises:exercises.length})
    await context.close()
  }
})
