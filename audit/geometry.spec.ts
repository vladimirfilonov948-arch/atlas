import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { appendFileSync, mkdirSync } from 'node:fs'
import { createBackup } from '../src/data/backup'
import type { CardLayouts } from '../src/domain/cardLayouts'
import { at, fixture, program } from './fixture'

const root = process.env.ATLAS_AUDIT_EVIDENCE ?? 'audit-results/evidence'
mkdirSync(root,{recursive:true})
const record=(entry:object)=>appendFileSync(root+'/geometry.jsonl',JSON.stringify(entry)+'\n')
const sizes: CardLayouts = {
  dashboard: { desktop: [{id:'weight',rank:0,size:'S'},{id:'cycle',rank:1,size:'S'},{id:'nutrition',rank:2,size:'M'},{id:'water',rank:3,size:'L'}] },
  calendar: { desktop: [{id:'month',rank:0,column:1},{id:'nutrition',rank:1,column:1},{id:'cycles',rank:2,column:2},{id:'day',rank:3,column:2}] },
  settings: { desktop: [{id:'athlete',rank:0,column:1},{id:'data',rank:1,column:1},{id:'theme',rank:2,column:2},{id:'help',rank:3,column:2}] },
  analytics: { desktop: [{id:'training',rank:0,size:'M',column:1},{id:'strength',rank:1,size:'M',column:2},{id:'food',rank:2,hidden:true}] },
  nutrition: { desktop: [{id:'week',rank:0,size:'L'},{id:'water',rank:1,size:'M',column:1},{id:'intake',rank:2,size:'M',column:2}] },
  measurements: { desktop: [{id:'body',rank:0,column:1},{id:'weight',rank:1,column:2}] },
  assistant: { desktop: [{id:'quick',rank:0},{id:'cycle',rank:1},{id:'next',rank:2,hidden:true}] },
}
const alternative: CardLayouts = {
  dashboard: { desktop: [{id:'weight',rank:0,size:'L'},{id:'nutrition',rank:1,size:'S'},{id:'cycle',rank:2,size:'S'}] },
  calendar: { desktop: [{id:'month',rank:0,column:1},{id:'nutrition',rank:1,column:2},{id:'day',rank:2,column:1},{id:'cycles',rank:3,column:2}] },
  settings: { desktop: [{id:'theme',rank:0,column:1},{id:'help',rank:1,column:2},{id:'data',rank:2,column:1}] },
  analytics: { desktop: [{id:'strength',rank:0,size:'M',column:1},{id:'training',rank:1,column:2},{id:'profile',rank:2,hidden:true}] },
  nutrition: { desktop: [{id:'week',rank:0,size:'S'},{id:'water',rank:1,column:2},{id:'intake',rank:2,column:1}] },
  measurements: { desktop: [{id:'weight',rank:0,column:1},{id:'body',rank:1,column:2}] },
  assistant: { desktop: [{id:'next',rank:0},{id:'cycle',rank:1,hidden:true},{id:'quick',rank:2}] },
}
const compositions = [
  { title: 'стандартная', settings: undefined },
  { title: 'сохранённая', settings: sizes },
  { title: 'сохранённая 2', settings: alternative },
]
const routes = ['/', '/dashboard', '/calendar','/workouts','/workouts?view=history','/nutrition','/analytics','/measurements','/settings','/start']
const candidates=new Set<string>()
async function geometry(page:Page,route:string,width:number,theme:string,layout:string) {
  await page.locator('main h1').first().waitFor({timeout:8000})
  const content = route==='/nutrition' ? '.intake-layout .widget-grid' : route.startsWith('/workouts/session/') ? '.assistant-results' :
    route.startsWith('/workouts?view=history') ? '.workout-cards article' : route==='/workouts' ? '.workout-card' :
    route==='/measurements' ? '[data-widget=weight]' : route==='/analytics' ? '[data-widget=training]' : undefined
  if (content) await page.locator(content).first().waitFor({timeout:8000})
  await page.waitForTimeout(140)
  await page.evaluate(async () => { await document.fonts.ready; await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))) })
  const value = await page.evaluate(()=>{
    const visible=(e:Element)=>(e as HTMLElement).checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) && e.getBoundingClientRect().width>0
    const box=(e:Element)=>{
      const r=e.getBoundingClientRect(), round=(n:number)=>Math.round(n*100)/100
      return {x:round(r.left),y:round(r.top + window.scrollY),w:round(r.width),h:round(r.height),
        right:round(r.right),bottom:round(r.bottom + window.scrollY)}
    }
    const label=(e:Element)=>e.querySelector('h2,h3,summary')?.textContent?.trim().replace(/\s+/g,' ').slice(0,115) || e.getAttribute('aria-label') || e.getAttribute('data-widget') || e.tagName
    const include='[data-widget],article.surface,section.surface,.surface,.assistant-aside,.training-side,.atlas-cycle-column,.assistant-next-plan'
    const groups=[...document.querySelectorAll('main .adaptive-cards,main .widget-grid, main .panel-columns, main .panel-stack, main .workout-cards, main .assistant-layout, main .training-layout')]
      .filter(visible).flatMap((root,index)=>{
        const cards=[...root.children].filter(e=>e.matches(include)&&visible(e)).map(e=>({label:label(e),widget:e.getAttribute('data-widget'),size:e.getAttribute('data-size'),
          column:e.getAttribute('data-column'), dynamic:!!e.querySelector('details,form,canvas,svg[aria-label]')||e.matches('details'), ...box(e)}))
        if(!cards.length)return []
        const pairs: {axis:string;first:string;second:string;gap:number;topDelta?:number;bottomDelta?:number;widthDelta?:number;sizes?:string;dynamic?:boolean}[]=[]
        const yOverlap=(a:typeof cards[number],b:typeof a)=>Math.min(a.bottom,b.bottom)-Math.max(a.y,b.y)
        const xOverlap=(a:typeof cards[number],b:typeof a)=>Math.min(a.right,b.right)-Math.max(a.x,b.x)
        for(const a of cards){
          const adjacentX=cards.filter(b=>b!==a&&b.x>=a.right-1&&yOverlap(a,b)>2).sort((a,b)=>a.x-b.x)[0]
          if(adjacentX) pairs.push({axis:'X', first:a.label,second:adjacentX.label,gap:Math.round((adjacentX.x-a.right)*100)/100,
            topDelta:Math.abs(adjacentX.y-a.y),bottomDelta:Math.abs(adjacentX.bottom-a.bottom),widthDelta:Math.abs(adjacentX.w-a.w),
            sizes:(a.size??'?')+'/'+(adjacentX.size??'?'),dynamic:a.dynamic||adjacentX.dynamic})
          const adjacentY=cards.filter(b=>b!==a&&b.y>=a.bottom-1&&xOverlap(a,b)>Math.min(a.w,b.w)/2).sort((a,b)=>a.y-b.y)[0]
          if(adjacentY) pairs.push({axis:'Y',first:a.label,second:adjacentY.label,gap:Math.round((adjacentY.y-a.bottom)*100)/100})
        }
        let overlaps=0
        cards.forEach((a,i)=>cards.slice(i+1).forEach(b=>{ if(yOverlap(a,b)>1&&xOverlap(a,b)>1) overlaps++ }))
        return [{index,className:root.className,gap:getComputedStyle(root).gap,cards,pairs,overlaps}]
      })
    const axes=[...document.querySelectorAll('main .atlas-balanced-heading h2,main .atlas-axis-heading h2,main .assistant-metrics b,main .assistant-quick-actions .data-button')]
      .filter(visible).map(e=>{
        const text=document.createRange();text.selectNodeContents(e);const t=text.getBoundingClientRect(), b=e.getBoundingClientRect()
        return {name:e.textContent?.trim(),centerOffset:Math.round((t.left+t.width/2-b.left-b.width/2)*100)/100,...box(e)}
      })
    return {document:document.documentElement.scrollWidth,groups,axes}
  })
  record({route,width,theme,layout,...value})
  const horizontal = value.groups.flatMap(g=>g.pairs).filter(pair=>pair.axis==='X'&&pair.gap>9)
  if (route==='/dashboard' && horizontal.length && layout==='сохранённая' && width===1440 && theme==='dark' && !candidates.has('horizontal')) {
    candidates.add('horizontal')
    await page.screenshot({path:root+'/Горизонтальный промежуток между карточками 16 вместо 8 px.png',fullPage:true,animations:'disabled'})
  }
  if (route.startsWith('/workouts/session/') && width===1280 && theme==='light' && !candidates.has('touching')) {
    const glued=value.groups.some(group=>group.pairs.some(pair=>pair.axis==='Y'&&Math.abs(pair.gap)<1))
    if (glued) {
      candidates.add('touching')
      await page.screenshot({path:root+'/Соприкасающиеся карточки итогов и следующего занятия.png',fullPage:true,animations:'disabled'})
    }
  }
  if (route==='/analytics' && width===1024 && theme==='light' && layout==='стандартная' && !candidates.has('span-hole')) {
    if (value.groups.some(group=>group.pairs.some(pair=>pair.axis==='Y'&&pair.gap>100))) {
      candidates.add('span-hole')
      await page.screenshot({path:root+'/Пустота перед полноширинной карточкой аналитики.png',fullPage:true,animations:'disabled'})
    }
  }
  if (route==='/calendar' && width===1280 && theme==='light' && !candidates.has('vertical')) {
    const gaps=value.groups.flatMap(g=>g.pairs).filter(p=>p.axis==='Y'&&(p.gap>=12||p.gap<6))
    if(gaps.length) {
      candidates.add('vertical')
      await page.screenshot({path:root+'/Вертикальный промежуток карточек календаря вне допуска.png',fullPage:true,animations:'disabled'})
    }
  }
}

for(const theme of ['light','dark'] as const) test('DOM карточек · '+theme,async({page})=>{
  test.setTimeout(420_000)
  await page.setViewportSize({width:1440,height:960})
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.clock.setFixedTime(at)
  const selectedComposition = process.env.ATLAS_AUDIT_LAYOUT
  for(const composition of compositions.filter(option => !selectedComposition || option.title === selectedComposition)){
    const custom = !!composition.settings
    const second = composition.settings === alternative
    const initial=fixture(4,theme,1).data
    const variants=[program, ...[1,2,3].map(i=>({...program,id:'audit-variant-'+i,name:'Вариант программы № '+i,
      items:program.items.slice(i),notes:'Дополнительный шаблон для проверки разных объёмов карточек.'}))]
    const data=createBackup({...initial,templates:variants,settings:{...initial.settings,...(custom?{cardLayouts:composition.settings}:{})}})
    await page.goto('/settings')
    await page.getByLabel('Файл резервной копии').setInputFiles({name:'geometry.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
    await page.getByRole('dialog').getByRole('button',{name:'Заменить данные'}).click()
    await expect(page.getByText(/Данные импортированы/)).toBeVisible()
    const history=initial.sessions?.at(-1)?.id
    const all=[...routes,'/workouts/progression/'+program.id+'/'+program.items[0]!.id,...(history?['/workouts/session/'+history]:[])]
    for(const width of [1024,1280,1440,1920]){
      await page.setViewportSize({width,height:960})
      for(const route of all){
        await page.goto(route)
        if(custom&&route==='/dashboard') await expect(page.locator('[data-widget=weight]')).toHaveAttribute('data-size',second?'L':'S')
        if(custom&&route==='/calendar') await expect(page.locator('[data-widget=nutrition]')).toHaveAttribute('data-column',second?'2':'1')
        if(custom&&route==='/analytics') await expect(page.locator(second?'[data-widget=profile]':'[data-widget=food]')).toBeHidden()
        await geometry(page,route,width,theme,composition.title)
      }
    }
    if(custom){
      await page.goto('/dashboard')
      await page.reload()
      await expect(page.locator('[data-widget=weight]')).toHaveAttribute('data-size',second?'L':'S')
      record({state:'сохранение композиции после reload',theme,layout:composition.title,pass:true})
    }
  }
})
