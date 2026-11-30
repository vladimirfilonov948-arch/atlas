import type { ActivityReference } from './exerciseMetadata'
import { equipmentNames, muscles } from './workouts'
import type { Equipment, LoadKind, Muscle } from './workouts'
import type { Phase } from './workoutStages'

export { equipmentNames } from './workouts'
export type { Equipment } from './workouts'
export const stageNames = { strength: 'Силовая', warmup: 'Разминка', cardio: 'Кардио', cooldown: 'Заминка' } as const
type Entry = [string, string, string, Equipment, LoadKind, Muscle[], Muscle[], string, Phase?]

const entries: Entry[] = [
  ['bench','Жим штанги лёжа','жим лежа, bench press','barbell','external',['chest'],['triceps','frontDelts'],'Жим штанги от груди на горизонтальной скамье.'],
  ['inc-bench','Жим штанги на наклонной','наклонный жим','barbell','external',['chest'],['frontDelts','triceps'],'Жим на скамье с поднятой спинкой.'],
  ['db-bench','Жим гантелей лёжа','жим гантелей горизонтальный','dumbbells','external',['chest'],['triceps','frontDelts'],'Жим двух гантелей на горизонтальной скамье.'],
  ['inc-db','Жим гантелей на наклонной','жим гантелей под углом','dumbbells','external',['chest'],['frontDelts','triceps'],'Жим гантелей от груди на наклонной скамье.'],
  ['pushup','Отжимания','жим от пола','none','bodyweight',['chest'],['triceps','frontDelts'],'Сгибание и разгибание рук в упоре лёжа.'],
  ['fly','Разведения гантелей лёжа','разводка на грудь','dumbbells','external',['chest'],['frontDelts'],'Сведение рук над грудью лёжа.'],
  ['cross','Сведения в кроссовере','кроссовер','cable','external',['chest'],['frontDelts'],'Сведение рукоятей блоков перед корпусом.'],
  ['pecdeck','Сведения в тренажёре','бабочка, pec deck','machine','external',['chest'],['frontDelts'],'Сведение плечевых рычагов перед грудью.'],
  ['chest-press','Жим от груди в тренажёре','грудной жим сидя','machine','external',['chest'],['triceps','frontDelts'],'Горизонтальный жим рукоятей сидя.'],
  ['pullup','Подтягивания','турник, pull up','bar','bodyweight',['lats'],['biceps','forearms','upperBack'],'Подъём к перекладине прямым хватом.'],
  ['pullup-added','Подтягивания с отягощением','турник с весом','belt','weighted',['lats'],['biceps','forearms','upperBack'],'Подтягивания с дополнительным грузом.'],
  ['pullup-assisted','Подтягивания с противовесом','гравитрон, помощь','machine','assisted',['lats'],['biceps','forearms','upperBack'],'Подтягивания на платформе с регулируемой помощью.'],
  ['chin','Подтягивания обратным хватом','chin up','bar','bodyweight',['lats','biceps'],['upperBack','forearms'],'Подтягивания ладонями к себе.'],
  ['pulldown','Тяга верхнего блока','вертикальная тяга, lat pulldown','cable','external',['lats'],['biceps','upperBack'],'Тяга рукояти верхнего блока к груди.'],
  ['bar-row','Тяга штанги в наклоне','тяга к поясу','barbell','external',['lats','upperBack'],['biceps','lowerBack'],'Тяга штанги к корпусу в наклоне.'],
  ['db-row','Тяга гантели к поясу','тяга одной рукой','dumbbells','external',['lats','upperBack'],['biceps','forearms'],'Тяга гантели в наклоне с опорой.'],
  ['seat-row','Горизонтальная тяга блока','тяга сидя','cable','external',['lats','upperBack'],['biceps','rearDelts'],'Тяга рукояти к поясу сидя.'],
  ['chest-row','Тяга с упором грудью','рычажная тяга','machine','external',['upperBack','lats'],['biceps','rearDelts'],'Тяга рычагов с опорой корпуса.'],
  ['band-row','Тяга резинки к поясу','горизонтальная тяга резины','band','external',['lats','upperBack'],['biceps'],'Тяга закреплённой резинки к поясу.'],
  ['pullover','Пуловер на блоке','тяга прямыми руками','cable','external',['lats'],[], 'Опускание верхней рукояти почти прямыми руками.'],
  ['back-ext','Гиперэкстензия','разгибание спины','machine','bodyweight',['lowerBack'],['glutes','hamstrings'],'Разгибание корпуса на скамье.'],
  ['ohp','Армейский жим','жим стоя, overhead press','barbell','external',['frontDelts','sideDelts'],['triceps'],'Жим штанги вверх стоя.'],
  ['db-ohp','Жим гантелей сидя','жим на плечи','dumbbells','external',['frontDelts','sideDelts'],['triceps'],'Жим гантелей над головой сидя.'],
  ['lat-raise','Махи гантелями в стороны','разведения, lateral raise','dumbbells','external',['sideDelts'],[], 'Подъём гантелей в стороны.'],
  ['rear-fly','Обратные разведения','задняя дельта, обратная бабочка','machine','external',['rearDelts'],['upperBack'],'Разведение рукоятей назад сидя лицом к опоре.'],
  ['facepull','Тяга каната к лицу','face pull, фейс пул','cable','external',['rearDelts','upperBack'],['biceps'],'Тяга каната к лицу с разведением локтей.'],
  ['front-raise','Подъём гантелей перед собой','махи вперёд','dumbbells','external',['frontDelts'],[], 'Подъём гантелей перед корпусом.'],
  ['shrug','Шраги с гантелями','шраги, трапеции','dumbbells','external',['upperBack'],['forearms'],'Подъём плеч с гантелями в опущенных руках.'],
  ['curl','Подъём штанги на бицепс','сгибание рук со штангой','barbell','external',['biceps'],['forearms'],'Сгибание рук со штангой стоя.'],
  ['hammer','Молотки','молотковые сгибания','dumbbells','external',['biceps','forearms'],[], 'Сгибание рук нейтральным хватом.'],
  ['db-curl','Сгибания с гантелями','подъём гантелей на бицепс','dumbbells','external',['biceps'],['forearms'],'Сгибание рук с разворотом ладоней вверх.'],
  ['cable-curl','Сгибание рук на блоке','бицепс на нижнем блоке','cable','external',['biceps'],['forearms'],'Сгибание локтей с нижней рукоятью.'],
  ['wrist-curl','Сгибание кистей с гантелями','предплечья','dumbbells','external',['forearms'],[], 'Сгибание кистей с опорой предплечий.'],
  ['french','Французский жим','разгибание лёжа','barbell','external',['triceps'],[], 'Разгибание локтей со штангой лёжа.'],
  ['pushdown','Разгибания рук на блоке','трицепс, канат вниз','cable','external',['triceps'],[], 'Разгибание локтей с верхнего блока.'],
  ['dips','Отжимания на брусьях','брусья, dips','bars','bodyweight',['triceps','chest'],['frontDelts'],'Сгибание и разгибание рук в упоре на брусьях.'],
  ['dips-added','Отжимания на брусьях с весом','брусья с отягощением','belt','weighted',['triceps','chest'],['frontDelts'],'Отжимания на брусьях с дополнительным грузом.'],
  ['dips-assisted','Брусья с противовесом','гравитрон на трицепс','machine','assisted',['triceps','chest'],['frontDelts'],'Отжимания с регулируемой помощью платформы.'],
  ['oh-triceps','Разгибание гантели из-за головы','трицепс над головой','dumbbells','external',['triceps'],[], 'Разгибание локтей с гантелью над головой.'],
  ['squat','Приседания со штангой','присед, back squat','barbell','external',['quads','glutes'],['abs','lowerBack'],'Приседание со штангой на верхней части спины.'],
  ['front-squat','Фронтальные приседания','фронтальный присед','barbell','external',['quads','glutes'],['abs','upperBack'],'Приседание со штангой перед плечами.'],
  ['air-squat','Приседания с собственным весом','присед без веса, air squat','none','bodyweight',['quads','glutes'],['abs'],'Приседание без отягощения.'],
  ['goblet','Гоблет-приседания','кубковый присед','dumbbells','external',['quads','glutes'],['abs'],'Приседание с гантелью перед грудью.'],
  ['leg-press','Жим ногами','платформа','machine','external',['quads','glutes'],['hamstrings'],'Разгибание ног на платформе тренажёра.'],
  ['hack','Гакк-приседания','гакк машина','machine','external',['quads','glutes'],[], 'Приседание в направляющих тренажёра.'],
  ['reverse-lunge','Выпады назад без веса','обратные выпады','none','bodyweight',['quads','glutes'],['abs'],'Шаг назад с возвращением в стойку.'],
  ['lunge','Выпады с гантелями','выпады назад','dumbbells','external',['quads','glutes'],['hamstrings'],'Шаг назад с последующим подъёмом в стойку.'],
  ['split','Болгарские сплит-приседания','болгарские выпады','dumbbells','external',['quads','glutes'],['abs'],'Приседание на передней ноге с задней на опоре.'],
  ['leg-ext','Разгибание ног сидя','квадрицепс в тренажёре','machine','external',['quads'],[], 'Разгибание коленей сидя в тренажёре.'],
  ['leg-curl','Сгибание ног лёжа','бицепс бедра','machine','external',['hamstrings'],[], 'Сгибание коленей лёжа в тренажёре.'],
  ['rdl','Румынская тяга','румынка, RDL','barbell','external',['hamstrings','glutes'],['lowerBack','forearms'],'Наклон с отведением таза назад и штангой перед ногами.'],
  ['deadlift','Становая тяга','классическая тяга','barbell','external',['glutes','hamstrings','quads'],['lowerBack','upperBack','forearms'],'Подъём штанги с пола стоя.'],
  ['hip-thrust','Ягодичный мост со штангой','хип траст, hip thrust','barbell','external',['glutes'],['hamstrings'],'Разгибание таза со штангой и опорой лопаток.'],
  ['bridge','Ягодичный мост на полу','мост без веса','none','bodyweight',['glutes'],['hamstrings'],'Подъём таза лёжа с опорой на стопы.'],
  ['kickback','Отведение бедра назад на блоке','махи ногой назад','cable','external',['glutes'],[], 'Отведение ноги назад с нижнего блока.'],
  ['band-abd','Отведение бедра с резинкой','разведение ног, ягодицы','band','external',['glutes'],[], 'Отведение ноги в сторону против сопротивления резинки.'],
  ['calf-stand','Подъём на носки стоя','икры стоя','machine','external',['calves'],[], 'Подъём пяток с опорой передней части стопы.'],
  ['calf-sit','Подъём на носки сидя','икры сидя','machine','external',['calves'],[], 'Подъём пяток с нагрузкой на коленях сидя.'],
  ['calf-floor','Подъём на носки без веса','икры дома','none','bodyweight',['calves'],[], 'Подъём пяток стоя с собственным весом.'],
  ['plank','Планка','упор на предплечьях','none','timed',['abs'],['frontDelts'],'Удержание корпуса в упоре на предплечьях.'],
  ['side-plank','Боковая планка','планка на боку','none','timed',['abs'],['glutes'],'Удержание корпуса в боковом упоре.'],
  ['crunch','Скручивания','пресс лёжа','none','bodyweight',['abs'],[], 'Подъём плеч с приближением рёбер к тазу.'],
  ['leg-raise','Подъём ног в висе','колени в висе','bar','bodyweight',['abs'],['forearms'],'Подъём ног с подкручиванием таза в висе.'],
  ['deadbug','Мёртвый жук','dead bug','none','bodyweight',['abs'],[], 'Попеременное выпрямление противоположных руки и ноги лёжа.'],
  ['pallof','Жим Палофа','pallof press','band','external',['abs'],[], 'Выпрямление рук с сопротивлением повороту корпуса.'],
  ['joint-warm','Суставная разминка','круговые движения, мобилизация','none','bodyweight',[],[],'Плавные движения в основных суставах перед занятием.','warmup'],
  ['band-warm','Разведения с резинкой','разминка плеч, pull apart','band','external',['rearDelts','upperBack'],[],'Разведение рук перед корпусом с лёгким сопротивлением.','warmup'],
  ['walk-warm','Ходьба для разминки','разогрев на дорожке','treadmill','timed',['quads','calves'],['glutes'],'Спокойная ходьба перед основной частью занятия.','warmup'],
  ['run','Бег на дорожке','бег, treadmill','treadmill','timed',['quads','calves'],['glutes','hamstrings'],'Бег на беговой дорожке.','cardio'],
  ['walk','Ходьба','пешая прогулка','none','timed',['quads','calves'],['glutes'],'Ходьба без специальных снарядов.','cardio'],
  ['bike','Велотренажёр','велосипед, сайкл','bike','timed',['quads'],['glutes','calves'],'Педалирование на стационарном велосипеде.','cardio'],
  ['ellipse','Эллипсоид','эллипс, орбитрек','elliptical','timed',['quads','glutes'],['calves'],'Непрерывное движение на эллиптическом тренажёре.','cardio'],
  ['rower','Гребля на тренажёре','гребной, rowing','rower','timed',['quads','upperBack'],['lats','glutes','biceps'],'Циклическая гребля сидя на тренажёре.','cardio'],
  ['stretch','Лёгкая растяжка','растяжка, заминка','none','timed',[],[],'Спокойные движения для завершения занятия.','cooldown'],
  ['walk-cool','Спокойная ходьба после занятия','ходьба для заминки','none','timed',['quads','calves'],['glutes'],'Ходьба в спокойном темпе после основной части.','cooldown'],
]

export const exerciseCatalog = entries.map(([slug, name, aliases, equipment, kind, primaryMuscles, secondaryMuscles, notes, stage = 'strength']) => ({
  id: 'atlas-catalog-' + slug, name, aliases, equipment, kind, primaryMuscles, secondaryMuscles, notes, stage,
  weightBasis: equipment === 'dumbbells' ? 'perDumbbell' as const : 'total' as const,
}))
export type CatalogExercise = typeof exerciseCatalog[number]
export const catalogById = new Map(exerciseCatalog.map((item) => [item.id, item]))

export function normalizeExerciseQuery(value: string) { return value.trim().toLocaleLowerCase('ru').replaceAll('ё', 'е') }
export function filterCatalog(query: string, muscle?: Muscle, equipment?: Equipment, stage?: Phase) {
  const words = normalizeExerciseQuery(query).split(/\s+/)
  return exerciseCatalog.filter((item) => (!muscle || [...item.primaryMuscles, ...item.secondaryMuscles].includes(muscle)) &&
    (!equipment || item.equipment === equipment) && (!stage || item.stage === stage) && words.every((word) =>
      normalizeExerciseQuery([item.name, item.aliases, ...item.primaryMuscles.map((id) => muscles[id]), equipmentNames[item.equipment]].join(' ')).includes(word)))
}

export function stageReference(row: CatalogExercise): ActivityReference | undefined {
  if (row.stage === 'strength') return undefined
  return { ...row, stage: row.stage }
}
