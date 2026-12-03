# Архитектура АТЛАСА на контрольном коммите

## Состояние на 3 декабря 2026 года

| Что сверено | Результат |
| --- | --- |
| Исходники | `main` и рабочая копия на `2b9230a39b001a6efebcdc852fde5352d9b56a44`, merge PR №21 со стабилизацией UX-01–UX-12. Версия сборки — **1.5.1** по `package.json` и `vite.config.ts`. Коммит `1597c06` из плана предшествует этой точке. [Контрольный коммит](https://github.com/vladimirfilonov948-arch/atlas/commit/2b9230a39b001a6efebcdc852fde5352d9b56a44) · [PR №21](https://github.com/vladimirfilonov948-arch/atlas/pull/21) · [Версия пакета](package.json) |
| Опубликованный релиз | Последнее развёртывание GitHub Pages в среде `github-pages` — `8237704615` на том же полном SHA. Статус `success`, целевой адрес `https://atlasfitness.ru/`, завершение 2 декабря в 23:39 МСК. В ручном Deploy успешно отработали проверка URL и публикация проверенного артефакта. [Deploy](https://github.com/vladimirfilonov948-arch/atlas/actions/runs/46963487219) · [Конфигурация](.github/workflows/deploy.yml) |
| CI контрольного коммита | `Tests and builds` прошёл на push в `main` 2 декабря. По статусам шагов прошли TypeScript, Vitest, сборки для `/` и `/atlas/`, проверка обоих артефактов, сборка исходной 1.4.1 (`7c1bb79`), Playwright Chromium с обновлением с 1.4.1 и регрессии EXTREME. Проверка в Deploy также прошла. [Запуск CI](https://github.com/vladimirfilonov948-arch/atlas/actions/runs/46961575781) · [Workflow CI](.github/workflows/ci.yml) |
| Границы проверки | Маршруты, модель, точки входа и транзакции сверены выборочно по исходникам. Статусы CI прочитаны из GitHub Actions, архив логов недоступен из среды. В рамках инвентаризации тесты приложения локально не запускались. Прямой запрос к production через прокси среды получил HTTP 403, поэтому опубликованный SHA установлен по записи Pages, а SHA, фактически загруженный браузером, отдельно не проверен. Safari, физический iPhone, пользовательские данные и обновление с предыдущего фактического production вне проверки. [Порядок сверки версии и коммита](DEPLOY.md#проверка-опубликованного-сайта-и-данных) · [Регрессии PWA](tests/e2e/pwa.spec.ts) |

[План 1.6.0](ROADMAP.md) · [Маршруты, переходы и дубли](NAVIGATION.md) · [Открытые вопросы](BACKLOG.md)

## Ментальная карта

```mermaid
flowchart TD
    Library["Тренировки · упражнения и шаблоны"] --> Calendar["Календарь · циклы и плановые занятия"]
    Starter["Персональный старт · анкета и готовая программа"] --> Library
    Starter --> Calendar
    Starter --> Settings["Настройки · профиль и локальные данные"]
    Calendar --> Assistant["Ассистент · прошлое, текущее и следующее занятие"]
    Library --> Session["Сессия · выполнение и подтверждённый факт"]
    Assistant --> Session
    Calendar --> Session
    Session --> Oracle["ORACLE · прогноз, решение и история целей"]
    Oracle -->|"цель позиции и предпросмотр"| Calendar
    Oracle --> Library
    Session --> Insights["Аналитика · история упражнений, профиль и прогнозы"]
    Oracle --> Insights
    Settings --> Nutrition["Питание · ориентиры и дневной учёт"]
    Calendar --> Nutrition
    Session --> Nutrition
    Measures["Замеры · вес и обхваты"] --> Nutrition
    Measures --> Insights
    Nutrition --> Insights
    Insights --> Dashboard["Дашборд · персональный обзор"]
    Nutrition --> Dashboard
    Calendar --> Dashboard
    Measures --> Dashboard
```

Карты разделов показывают чтение данных и передачу контекста. Переходы по интерфейсу описаны в [NAVIGATION.md](NAVIGATION.md).

## Слои и связи

- Клиентское PWA на React, TypeScript, React Router и Vite. `main.tsx` устанавливает базовый путь и запускает регистрацию Service Worker. `AppShell` задаёт общую навигацию, тему, контекстную помощь и статус офлайна. Маршруты загружаются напрямую или через `lazy` по реестру. [Точка входа](src/main.tsx) · [Реестр](src/app/App.tsx) · [Оболочка](src/app/AppShell.tsx)
- Экраны и общие UI-компоненты обращаются к `AtlasRepository` для локального чтения и записи. `domain/` содержит преобразования и вычисления. `ProgressionStore` ведёт хранение и переходы состояния прогрессии. Dexie обслуживает IndexedDB `atlas` текущего origin и профиля браузера. GitHub Pages раздаёт статическую сборку. [Репозиторий](src/data/repository.ts) · [Хранилище прогрессии](src/data/progressionStore.ts) · [Схема](src/data/database.ts)
- При запуске `resolvePlan()` берёт шаблон, фактическое расписание, позиционное состояние и локальные переопределения. `createSession()` фиксирует снимок программы, упражнений, недели и целей. `startSession()` сохраняет сессию и связь с планом одной транзакцией. `saveSession()` проверяет ревизию и обновляет факт, связанный план и прогрессию в общей транзакции. [Репозиторий](src/data/repository.ts) · [Модель сессии](src/domain/sessions.ts)
- История упражнения, профиль мышц и часть аналитики строятся по завершённым сессиям и подтверждённым рабочим подходам из снимков. Ориентиры питания используют профиль, замеры, цикл и плановые или фактические тренировки. Дневник потребления и подтверждённые поправки калорийности хранятся отдельно. [Аналитика](src/domain/analytics.ts) · [Тренировочный профиль](src/domain/trainingProfile.ts) · [Расчёт питания](src/domain/nutrition.ts) · [Поправки](src/domain/adaptation.ts)
- ORACLE использует `evaluateProgression()` и функции направляемой тренировки, включая `forecastProgression()` и `comparePerformance()`. Базовая цель позиции, цель с коэффициентом недели, рабочий вес сессии, факт подхода, прогноз и подтверждённое решение имеют разные источники. Подтверждение и разрешённые автошаги проходят через `ProgressionStore`. [Прогрессия](src/domain/progression.ts) · [Прогноз и сравнение](src/domain/guidedProgression.ts) · [Запись решений](src/data/progressionStore.ts)
- `getLastExerciseGoal()` читает журнал изменений с привязкой к сессии и сопоставляет упражнение по ID, виду нагрузки и, для веса, единице и базе. Точки вызова — редактор позиции планового занятия и выбор упражнения в сессии. `resolvePlan()` подхватывает состояние позиции текущего шаблона, а `copyTemplate()` создаёт новые ID шаблона и позиций без копирования позиционного состояния. Это фактические механизмы до этапа MEMORY. [Хранилище](src/data/repository.ts) · [Редактор плановой позиции](src/features/workouts/PlannedPositionEditor.tsx) · [Выбор упражнения в сессии](src/features/sessions/SessionExercisePicker.tsx)
- Кэш Service Worker хранит ресурсы сборки отдельно от IndexedDB. Production-сборка добавляет список ресурсов и контрольные суммы. Установка обновления учитывает готовность кэша, согласие пользователя, активную тренировку и другие вкладки. [Клиент обновления](src/app/offline.ts) · [Service Worker](scripts/service-worker.js) · [Сборка Service Worker](scripts/build-worker.mjs)

## Карта данных

Схема IndexedDB — **11**, формат `atlas-backup` читает версии **1–15** и выбирает версию экспорта по содержимому. В схеме 20 хранилищ. [Схема и индексы](src/data/database.ts) · [Состав экспортируемых данных](src/data/model.ts) · [Формат JSON](src/data/backup.ts)

| Хранилища | Модель, ключи и назначение |
| --- | --- |
| `settings`, `profiles`, `libraryPreferences` | `settings.key` для темы, раскладок, отметки экспорта и анкеты. `profiles.id = athlete` для профиля. `libraryPreferences.key = library` для сценариев периодизации, активностей, скрытых записей каталога и списка панелей дашборда. [Модель](src/data/model.ts) · [Настройки библиотек](src/domain/libraryPreferences.ts) |
| `cycles`, `planned` | `TrainingCycle.id` хранит период, цель, недельную нагрузку, исходную траекторию и настройки расписания. `PlannedWorkout.id` хранит дату, `templateId`, необязательные `cycleId` и уникальный `sessionId`, статус, ручной или автоматический источник, маркер скрытия и локальные переопределения. [Циклы](src/domain/training.ts) · [Расписание](src/domain/schedule.ts) |
| `exercises`, `templates` | `Exercise.id` связывает записи по упражнению. `WorkoutTemplate.id` содержит позиции с собственными ID, ссылкой `exerciseId` и `Prescription`, а также этапы и позиции без заданного стартового веса. Встроенный каталог и готовые программы поставляются с приложением. [Упражнения и шаблоны](src/domain/workouts.ts) · [Каталог](src/domain/exerciseCatalog.ts) · [Программы](src/domain/starterPrograms.ts) |
| `sessions` | `WorkoutSession.id`, `revision`, уникальный `activeKey` для текущей сессии. Снимки несут ссылки на исходные ID, имя, мышцы, план, рабочие цели и этапы. Для подхода хранятся `target`, редактируемый `draft`, подтверждённый `actual` и статус. Календарная дата отделена от отметок начала, конца, паузы и таймеров. [Модель сессии](src/domain/sessions.ts) |
| `progressionStates`, `progressionRecords`, `progressionHistory` | Состояние привязано к паре `templateId + positionId`, включает политику, поколение и базу сопоставления. Запись рекомендации хранит источник, доказательства, статус и признак пересмотра. Журнал хранит «до/после», причину и возможную ссылку на сессию. [Типы](src/domain/progression.ts) · [Операции](src/data/progressionStore.ts) |
| `measurements`, `measurementMetrics`, `nutritionAdjustments` | Записи замеров по ID с индексами показателя и даты, справочник пользовательских показателей и журнал решений о поправках по циклу и дате. [Замеры](src/domain/measurements.ts) · [Поправки](src/domain/adaptation.ts) |
| `nutrition`, `caloriesLog`, `waterLog`, `wellness`, `periods` | Единичные настройки питания и самочувствия, дневная запись калорий и БЖУ по дате, записи воды по ID и дате, записи менструального цикла по ID и дате начала. [Питание](src/domain/nutrition.ts) · [Дневники и настройки](src/domain/wellness.ts) |
| `recovery` | Локальный снимок `before-import`. Валидация предшествует импорту, замена данных и запись снимка выполняются в одной транзакции. Экспорт по умолчанию исключает чувствительную часть менструального модуля. [Репозиторий](src/data/repository.ts) · [Формат JSON](src/data/backup.ts) |

## Матрица функций и указатель по исходникам

Строки опираются на просмотренные точки входа и сигнатуры. Последняя колонка указывает, с какого теста начинать проверку конкретной функции.

| Функция | Где доступна | Куда идти в коде | Опорная проверка |
| --- | --- | --- | --- |
| Анкета, подбор, шесть готовых программ, применение или копирование, стартовые веса | Ассистент, Дашборд, Настройки, Персональный старт, Тренировки | `rankPrograms()`, `buildStarterPlan()` в [starterPrograms.ts](src/domain/starterPrograms.ts), `applyStarter()`, `setStarterWeights()` в [repository.ts](src/data/repository.ts) | [Мастер](tests/e2e/starter.spec.ts) |
| Каталог, свои упражнения и активности, архив и скрытие, шаблоны, позиции, этапы, копии | Тренировки, редакторы выбора упражнения | [Редактор шаблона](src/features/workouts/TemplateEditor.tsx) · [Справочник упражнений](src/domain/exerciseCatalog.ts) · [Модель предписаний](src/domain/workouts.ts) | [Жизненный цикл упражнения](tests/e2e/ux10-lifecycle.spec.ts) |
| Цикл, периодизация, история циклов, расписание, ручные занятия, перенос и пропуск | Календарь, запланированная тренировка в Ассистенте; настройка сценариев доступна в Календаре | `cycleWeeks()`, `weekOnDate()` в [training.ts](src/domain/training.ts), `generateSchedule()`, `suggestedWorkout()` в [schedule.ts](src/domain/schedule.ts), `PlanForm` в [PlannedWorkout.tsx](src/features/calendar/PlannedWorkout.tsx) | [Расписание](tests/e2e/schedule.spec.ts) · [История после смены цикла](audit/cycle-lifecycle.spec.ts) |
| Запуск и продолжение, таймеры, подходы и этапы, пауза, щадящий режим, замены, завершение и редактирование факта | Ассистент, Календарь, Тренировки, экран сессии | [Запуск](src/features/calendar/WorkoutLaunch.tsx) · [Экран сессии](src/features/sessions/SessionPage.tsx) · [Направляемая тренировка](src/features/sessions/GuidedWorkout.tsx) · [Правки сессии](src/domain/sessionChanges.ts) | [Направляемая тренировка](tests/e2e/guided-workout.spec.ts) · [Запуск сохранённого плана офлайн](tests/e2e/functional-dec01.spec.ts) |
| ORACLE. Двойная, линейная, временная и ручная прогрессии, прогноз, разрешённый автошаг, подтверждение, отмена и журнал | Направляемая сессия, итоги, прогрессия позиции, история и аналитика | `evaluateProgression()` в [progression.ts](src/domain/progression.ts) · [Прогноз](src/domain/guidedProgression.ts) · [Сохранение решений](src/data/progressionStore.ts) | [ORACLE](tests/e2e/oracle-progression.spec.ts) · [Режимы](tests/e2e/oracle-progression-methods.spec.ts) |
| История тренировок, рабочие подходы, объём, рекорды, профиль мышц, график и прогноз упражнения | Тренировки, итоги, Аналитика, сводки Дашборда | `exerciseHistory()`, `trainingStatistics()`, `strengthForecast()` в [analytics.ts](src/domain/analytics.ts), `trainingProfile()` в [trainingProfile.ts](src/domain/trainingProfile.ts) | [Аналитика](tests/e2e/insights.spec.ts) · [Сопоставимость ORACLE](tests/e2e/oracle-progression.spec.ts) |
| Рекомендации калорий и БЖУ, дневник потребления и воды, недельные итоги и адаптация | Питание, быстрый учёт на Дашборде, сводка в Аналитике | `calculateNutrition()` в [nutrition.ts](src/domain/nutrition.ts), `nutritionAdaptation()` в [adaptation.ts](src/domain/adaptation.ts) · [Дневник](src/features/wellness/IntakePanel.tsx) | [Питание](tests/e2e/nutrition.spec.ts) · [Проверки расчёта](tests/nutrition.test.ts) |
| Вес, обхваты, пользовательские показатели, история и траектория | Замеры, сводка Дашборда; данные используются в Питании и Аналитике | [Экран замеров](src/features/measurements/MeasurementsPage.tsx) · `cycleTrajectory()`, `weightForecast()` в [measurements.ts](src/domain/measurements.ts) | [Замеры и аналитика](tests/e2e/insights.spec.ts) · [Геометрия и черновики](audit/final-fixes.spec.ts) |
| Самочувствие, восстановление, опциональный менструальный модуль | Настройки, Календарь, активная тренировка и сводка Дашборда | [Менструальный модуль](src/features/wellness/PeriodPanel.tsx) · [Инструменты сессии](src/features/sessions/LiveSessionTools.tsx) · [Типы](src/domain/wellness.ts) | [Ассистент и дневники](tests/e2e/assistant130.spec.ts) |
| Тема, раскладки, обучение, профиль, бэкап, импорт, очистка и обновление PWA | Настройки, общая оболочка и карточки разделов | [Настройки](src/features/SettingsPage.tsx) · [Управление данными](src/features/DataManagement.tsx) · [Карточки](src/components/PersonalizedCards.tsx) · [Офлайн](src/app/offline.ts) | [Персонализация](tests/e2e/personalization.spec.ts) · [Данные](tests/e2e/data.spec.ts) · [PWA](tests/e2e/pwa.spec.ts) |
