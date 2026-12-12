# Документация «АЭМЗ Поток»

Единая документация монорепозитория. Начните с [../README.md](../README.md),
если нужен быстрый запуск; здесь — системное описание.

## Архитектура

| Документ | Содержание |
|---|---|
| [architecture/system-overview.md](architecture/system-overview.md) | компоненты, порты, потоки данных, отказоустойчивость |
| [architecture/data-model.md](architecture/data-model.md) | схема платформы, Dispatch-контура и модуля водителя |
| [modules/platform.md](modules/platform.md) | платформа: роли, разделы, API, проверки |
| [ai-helper.md](ai-helper.md) | ИИ-помощник GigaChat, память контактов, избранное, права |
| [modules/driver.md](modules/driver.md) | PWA/APK, синхронизация, офлайн, карта |
| [modules/ocr.md](modules/ocr.md) | OCR-конвейер, очередь, модели, вердикты |

## Интеграции

| Документ | Содержание |
|---|---|
| [integrations/yandex-routes.md](integrations/yandex-routes.md) | `rtext`, точная геометрия, OSRM-резерв |
| [integrations/инструкция-контур-1с.pdf](integrations/инструкция-контур-1с.pdf) (также [html](integrations/инструкция-контур-1с.html)) | инструкция интеграции «Контур 1С»: построение маршрута из 1С |

## Эксплуатация

| Документ | Содержание |
|---|---|
| [operations/deployment.md](operations/deployment.md) | сборка, запуск, порты, TLS, автозапуск |
| [operations/troubleshooting.md](operations/troubleshooting.md) | симптомы и исправления |
| [operations/backup-restore.md](operations/backup-restore.md) | SQLite: копирование и восстановление |
| [operations/инструкция-пользователя-водителя.md](operations/инструкция-пользователя-водителя.md) | инструкция пользователя приложения водителя |
| [operations/установка-приложения-на-телефон.md](operations/установка-приложения-на-телефон.md) | установка APK на телефон (пилот) |
| [security.md](security.md) | секреты, доступ, ПДн, аудит |

## Разработка и история

| Документ | Содержание |
|---|---|
| [development/monorepo.md](development/monorepo.md) | layout, subtree, правила, артефакты |
| [development/build-and-test.md](development/build-and-test.md) | сборка, typecheck, smoke, APK, OCR |
| [history/legacy-and-archive.md](history/legacy-and-archive.md) | старые репозитории и что с ними |
| [history/consolidation-2026-11-24.md](history/consolidation-2026-11-24.md) | акт объединения и проверки |
| [materials/](materials/) | паспорт проекта, презентация, речь |
| [../worklog.md](../worklog.md) | хронология задач |

## Статусы

- **Production-путь:** `src/` → платформа :3000, встроенный `/kontur`,
  `driver/` → модуль водителя :3102, `publish/` → gateway/Caddy.
- **Автономный стенд:** `driver/scripts/start-stack.sh` → платформа :3001,
  водитель :3002, роутер :3000. Оставлен для локальной демонстрации и истории.
- **Исторические репозитории:** `LogistikSITEnow2` (старая диспетчерская) и
  `LogistikSITE-next-security` (снимок платформы) не дублируются в монорепо;
  см. [history/legacy-and-archive.md](history/legacy-and-archive.md).
