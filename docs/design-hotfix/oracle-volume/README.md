# ORACLE. Проверка изменения рабочих подходов

Скриншоты сняты в Chromium на ширинах 390 и 1440 CSS px с тренировками на 1 и 2 декабря. Тест проверил число подходов и нагрузку в календаре и после запуска следующего занятия.

| Сценарий | Рекомендация | Следующее занятие |
| --- | --- | --- |
| 4 из 4, подтверждение | [Телефон](confirmed-recommendation-390.png) · [ПК](confirmed-recommendation-1440.png) | [Телефон](confirmed-next-390.png) · [ПК](confirmed-next-1440.png) |
| 4 из 4, выход без подтверждения | [Телефон](unconfirmed-recommendation-390.png) · [ПК](unconfirmed-recommendation-1440.png) | [Телефон](unconfirmed-next-390.png) · [ПК](unconfirmed-next-1440.png) |
| 4 из 4, отклонение | [Телефон](rejected-recommendation-390.png) · [ПК](rejected-recommendation-1440.png) | [Телефон](rejected-next-390.png) · [ПК](rejected-next-1440.png) |
| 3 из 4 досрочно, подтверждение | [Телефон](partial-confirmed-recommendation-390.png) · [ПК](partial-confirmed-recommendation-1440.png) | [Телефон](partial-confirmed-next-390.png) · [ПК](partial-confirmed-next-1440.png) |
| 3 из 4 досрочно, выход без подтверждения | [Телефон](partial-unconfirmed-recommendation-390.png) · [ПК](partial-unconfirmed-recommendation-1440.png) | [Телефон](partial-unconfirmed-next-390.png) · [ПК](partial-unconfirmed-next-1440.png) |
| Подход добавлен во время занятия | [Телефон](added-recommendation-390.png) · [ПК](added-recommendation-1440.png) | [Телефон](added-next-390.png) · [ПК](added-next-1440.png) |
| Четвёртый подход убран в ходе занятия | [Телефон](removed-recommendation-390.png) · [ПК](removed-recommendation-1440.png) | [Телефон](removed-next-390.png) · [ПК](removed-next-1440.png) |
| Исходные 3 уменьшены до 2 | [Телефон](reduced-recommendation-390.png) · [ПК](reduced-recommendation-1440.png) | [Телефон](reduced-next-390.png) · [ПК](reduced-next-1440.png) |
| Разминочный подход добавлен в ходе занятия | [Телефон](warmup-recommendation-390.png) · [ПК](warmup-recommendation-1440.png) | [Телефон](warmup-next-390.png) · [ПК](warmup-next-1440.png) |

## Действия в ассистенте

| Состояние | Скриншоты |
| --- | --- |
| Изменение числа подходов до старта | [Телефон](confirmed-matrix-editor-390.png) · [ПК](confirmed-matrix-editor-1440.png) |
| Подтверждение после 4 из 4 | [Телефон](confirmed-confirmation-390.png) · [ПК](confirmed-confirmation-1440.png) |
| Досрочное завершение после 3 из 4 | [Телефон](partial-confirmed-early-forecast-390.png) · [ПК](partial-confirmed-early-forecast-1440.png) |
| Добавление подхода во время занятия | [Телефон](added-adjusted-390.png) · [ПК](added-adjusted-1440.png) |
| Удаление четвёртого подхода | [Телефон](removed-adjusted-390.png) · [ПК](removed-adjusted-1440.png) |
| Сокращение плана до 2 подходов | [Телефон](reduced-adjusted-390.png) · [ПК](reduced-adjusted-1440.png) |


## Как меняется прогноз во время занятия

| Сценарий | До | После | Что показывает ORACLE |
| --- | --- | --- | --- |
| Добавить четвёртый рабочий | [Телефон](added-counter-before-390.png) · [ПК](added-counter-before-1440.png) | [Телефон](added-counter-after-390.png) · [ПК](added-counter-after-1440.png) | [Телефон](added-completed-390.png) · [ПК](added-completed-1440.png) |
| Убрать четвёртый рабочий | [Телефон](removed-counter-before-390.png) · [ПК](removed-counter-before-1440.png) | [Телефон](removed-counter-after-390.png) · [ПК](removed-counter-after-1440.png) | [Телефон](removed-completed-390.png) · [ПК](removed-completed-1440.png) |
| Оставить два рабочих | [Телефон](reduced-counter-before-390.png) · [ПК](reduced-counter-before-1440.png) | [Телефон](reduced-counter-after-390.png) · [ПК](reduced-counter-after-1440.png) | [Телефон](reduced-completed-390.png) · [ПК](reduced-completed-1440.png) |
| Добавить разминочный подход | [Телефон](warmup-counter-before-390.png) · [ПК](warmup-counter-before-1440.png) | [Телефон](warmup-counter-after-390.png) · [ПК](warmup-counter-after-1440.png) | [Телефон](warmup-warmup-forecast-390.png) · [ПК](warmup-warmup-forecast-1440.png) |

Разминочный подход на 5 кг. [Телефон](warmup-warmup-set-390.png) · [ПК](warmup-warmup-set-1440.png).
