# Передача этапа 02

- База инфраструктурного PR — `7d6b084acf0d28c9a054db7f5b1841f5607a5900`. На этой точке создана `develop`. Исходный CI контрольной точки из этапа 01 занял около 10 минут. [Базовый запуск](https://github.com/vladimirfilonov948-arch/atlas/actions/runs/46961575781)
- CI и процесс выпуска описаны в [TESTING](TESTING.md) и [DEPLOY](DEPLOY.md). Студия хранит управляющие карточки и шаблоны. [ATLAS Studio](https://github.com/vladimirfilonov948-arch/atlas-studio)
- После принятия инфраструктурного PR обновить `develop` до принятой `main` fast-forward. Если ветки уже разошлись, перенести `main` через PR в `develop`. После появления первого полного артефакта на `main` выполнить Deploy в режиме dry run.
- Защита `main` действует. GitHub API вернул HTTP 403 при записи правила `develop` после повторной проверки прав. До настройки обязательный PR в `develop` закреплён в правилах агентов.

## Защита develop через GitHub

1. Открыть [Settings → Rules → Rulesets](https://github.com/vladimirfilonov948-arch/atlas/settings/rules). Выбрать **New ruleset → New branch ruleset**. Название **Protect develop**, статус **Active**, целевая ветка строго `develop`, список исключений из правил пустой.
2. Включить **Restrict deletions**, **Block force pushes** и **Require a pull request before merging**. Для единственного владельца указать 0 обязательных одобрений. Правило **Protect main** оставить действующим.
3. После синхронизации и появления запуска CI на PR в `develop` включить **Require status checks to pass**. Выбрать **Tests and builds** от **GitHub Actions**. Сохранить и сверить список активных правил ветки.
