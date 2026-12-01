import { useWellness } from './wellness/useWellness'
import { Download, History, Trash2, Upload } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { applyOfflineUpdate, connectionLabels, deferOfflineUpdate, startOffline, useOffline } from '../app/offline'
import { useTheme } from '../app/theme'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { maxBackupBytes, parseBackup } from '../data/backup'
import type { AtlasBackup } from '../data/backup'
import { AtlasDataError } from '../data/model'
import { atlasRepository } from '../data/repository'

const exportDate = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' })
const buildDate = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
  timeZone: 'UTC', timeZoneName: 'short',
})
const offlineLabels = {
  ready: 'Готов к работе без интернета',
  preparing: 'Подготовка автономных ресурсов…',
  incomplete: 'Автономные ресурсы пока недоступны',
  unavailable: 'Автономный режим доступен в производственной сборке по HTTPS или на localhost',
}

const updateLabels = {
  downloading: 'Загрузка новой версии…',
  ready: 'Обновление готово к установке',
  installing: 'Установка обновления…',
  installed: 'Обновление завершено',
  failed: 'Ошибка обновления',
}

const updateSummary = {
  downloading: 'Загружается',
  ready: 'Готово к установке',
  installing: 'Устанавливается',
  installed: 'Установлено',
  failed: 'Ошибка проверки или установки',
}

function updateStatus(offline: ReturnType<typeof useOffline>) {
  if (offline.deferred && offline.updateStatus === 'ready') return 'Отложено'
  if (offline.updateStatus) return updateSummary[offline.updateStatus]
  if (offline.update) return 'Доступно'
  if (offline.connection === 'offline') return 'Проверка без сети недоступна'
  if (offline.connection === 'unreachable') return 'Сервис обновлений недоступен'
  if (offline.status === 'unavailable') return 'В этой сборке недоступно'
  if (offline.status !== 'ready' || offline.connection === 'checking') return 'Подготовка'
  return 'Новых обновлений не обнаружено'
}

type PendingChange = { kind: 'delete' } | { kind: 'import'; backup: AtlasBackup }

function downloadBackup(backup: AtlasBackup, prefix: string) {
  const file = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = `${prefix}-${backup.exportedAt.replaceAll(':', '-')}.json`
  document.body.append(link)
  try {
    link.click()
  } finally {
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

function describeError(error: unknown, fallback: string) {
  return error instanceof AtlasDataError ? error.message : fallback
}

export function DataManagement({ onDataChanged, profileDirty, profileBusy }: {
  onDataChanged: () => void; profileDirty: boolean; profileBusy: boolean
}) {
  const { reloadTheme } = useTheme()
  const offline = useOffline()
  const [database, setDatabase] = useState('Проверяется')
  const [lastExport, setLastExport] = useState<string>()
  const [persistent, setPersistent] = useState<boolean>()
  const [storageNotice, setStorageNotice] = useState<string>()
  const [requestingStorage, setRequestingStorage] = useState(false)
  const lock = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<PendingChange>()
  const [busy, setBusy] = useState(false)
  const sensitive = useWellness().data
  const [recoverySensitive, setRecoverySensitive] = useState(false)
  const [includePeriods, setIncludePeriods] = useState(false)
  const [hasRecovery, setHasRecovery] = useState(false)
  const [status, setStatus] = useState<string>()
  const [error, setError] = useState<string>()

  useEffect(() => {
    let active = true
    void atlasRepository.getActiveSession().then(
      () => { if (active) setDatabase('Доступна') }, () => { if (active) setDatabase('Недоступна') },
    )
    void atlasRepository.getLastExport().then((date) => { if (active) setLastExport(date) }, () => undefined)
    void navigator.storage?.persisted?.().then((value) => { if (active) setPersistent(value) }, () => undefined)
    void atlasRepository.getRecoveryBackup(true).then(
      (backup) => { if (active) { setHasRecovery(backup !== undefined); setRecoverySensitive(!!backup?.data.periods?.length || !!backup?.data.wellness?.periods) } },
      (failure: unknown) => {
        if (active) setError(describeError(failure, 'Не удалось прочитать данные.'))
      },
    )
    return () => { active = false }
  }, [])

  async function exportData(recovery = false) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError(undefined)
    setStatus(undefined)
    try {
      const backup = recovery
        ? await atlasRepository.getRecoveryBackup(includePeriods)
        : await atlasRepository.exportBackup(includePeriods)
      if (!backup) {
        setHasRecovery(false)
        throw new AtlasDataError('Копия перед импортом отсутствует.')
      }
      downloadBackup(backup, recovery ? 'atlas-before-import' : 'atlas-backup')
      setStatus('JSON-файл передан браузеру для скачивания.')
      if (!recovery) {
        try {
          await atlasRepository.recordBackupExport(backup.exportedAt)
          setLastExport(backup.exportedAt)
        } catch {
          setStatus('JSON-файл передан браузеру. Дату экспорта сохранить не удалось.')
        }
      }
    } catch (failure) {
      setError(describeError(failure, 'Не удалось скачать резервную копию.'))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  async function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file || lock.current || profileBusy) return
    lock.current = true
    setBusy(true)
    setError(undefined)
    setStatus(undefined)
    try {
      if (file.size > maxBackupBytes) {
        throw new AtlasDataError('Резервная копия превышает допустимый размер 16 МБ.')
      }
      setPending({ kind: 'import', backup: parseBackup(await file.text()) })
    } catch (failure) {
      setError(describeError(failure, 'Не удалось прочитать файл резервной копии.'))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  function cancelChange() {
    setPending(undefined)
    setError(undefined)
  }

  async function applyChange() {
    if (!pending || lock.current || profileBusy) return
    lock.current = true
    setBusy(true)
    setError(undefined)
    try {
      if (pending.kind === 'import') {
        await atlasRepository.importBackup(pending.backup)
        setHasRecovery(true)
        setRecoverySensitive(!!sensitive?.periods.length || !!sensitive?.settings.periods)
        setStatus('Данные импортированы. Копию данных до импорта можно скачать.')
      } else {
        await atlasRepository.clearUserData()
        setHasRecovery(false)
        setRecoverySensitive(false)
        setLastExport(undefined)
        setStatus('Все локальные данные и копия перед импортом удалены.')
      }
      setPending(undefined)
      reloadTheme()
      onDataChanged()
    } catch (failure) {
      setError(describeError(failure, 'Не удалось завершить операцию.'))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  async function requestPersistentStorage() {
    setRequestingStorage(true)
    try {
      const granted = await navigator.storage.persist()
      setPersistent(granted)
      setStorageNotice(granted ? 'Браузер разрешил постоянное хранение.' : 'Браузер оставил обычный режим хранения.')
    } catch {
      setStorageNotice('Браузер не смог обработать запрос.')
    } finally {
      setRequestingStorage(false)
    }
  }

  const deleting = pending?.kind === 'delete'

  return (
    <section className="surface data-panel" aria-labelledby="data-heading">
      <h2 id="data-heading">Управление данными</h2>
      <p className="data-description">Данные хранятся в этом браузере. JSON-копию можно перенести на другое устройство.</p>
      <dl className="app-data-status">
        <div><dt>Версия</dt><dd>{__ATLAS_VERSION__}</dd></div>
        <div><dt>Коммит</dt><dd>{__ATLAS_BUILD__.commit ? <>
          <code title={__ATLAS_BUILD__.commit}>{__ATLAS_BUILD__.commit.slice(0, 7)}</code>
          {__ATLAS_BUILD__.dirty && ' · локальные правки'}
        </> : 'Недоступен'}</dd></div>
        <div><dt>Дата сборки</dt><dd>{__ATLAS_BUILD__.builtAt
          ? <time dateTime={__ATLAS_BUILD__.builtAt}>{buildDate.format(new Date(__ATLAS_BUILD__.builtAt))}</time>
          : 'Режим разработки'}</dd></div>
        <div><dt>Статус обновления</dt><dd>{updateStatus(offline)}</dd></div>
        <div><dt>Автономная работа</dt><dd>{offlineLabels[offline.status]}</dd></div>
        <div><dt>Подключение</dt><dd>{connectionLabels[offline.connection]}</dd></div>
        <div><dt>Локальная база</dt><dd>{database}</dd></div>
        <div><dt>Последний экспорт</dt><dd>{lastExport && Number.isFinite(Date.parse(lastExport)) ? exportDate.format(new Date(lastExport)) : 'Копия ещё не создана'}</dd></div>
      </dl>
      {(offline.updateStatus || offline.update) && <div className="app-release-notice">
        {(offline.update || offline.updateStatus === 'downloading') && <strong>Доступно обновление АТЛАСА</strong>}
        {offline.release && <p>Версия {offline.release.version}</p>}
        {offline.updateStatus && <p role="status">{updateLabels[offline.updateStatus]}</p>}
        {offline.release && offline.release.notes.length > 0 && <ul>{offline.release.notes.map(note => <li key={note}>{note}</li>)}</ul>}
        {offline.update && <div className="data-actions">
          <button className="data-button" type="button" disabled={offline.busy || busy || profileDirty || profileBusy}
            onClick={() => void applyOfflineUpdate()}>Обновить приложение</button>
          {!offline.deferred && <button className="data-button" type="button" disabled={offline.busy}
            onClick={deferOfflineUpdate}>Отложить</button>}
          {offline.deferred && <span>Установка отложена</span>}
        </div>}
      </div>}
      {offline.notice && <p className="data-feedback" role="status">{offline.notice}</p>}
      {offline.status === 'incomplete' && <button className="data-button" type="button" onClick={() => void startOffline()}>Повторить подготовку</button>}
      {(!!sensitive?.periods.length || sensitive?.settings.periods || sensitive?.settings.periodLength !== undefined ||
          sensitive?.settings.bleedingLength !== undefined || recoverySensitive) && <label className="starter-check">
        <input type="checkbox" checked={includePeriods} onChange={(event) => setIncludePeriods(event.currentTarget.checked)} />
        Включить чувствительные данные менструального цикла в JSON
      </label>}
      <div className="data-actions">
        <button className="data-button" type="button" disabled={busy} onClick={() => void exportData()}>
          <Download size={17} aria-hidden="true" /> Экспорт
        </button>
        <button className="data-button" type="button" disabled={busy || profileBusy} onClick={() => input.current?.click()}>
          <Upload size={17} aria-hidden="true" /> Импорт
        </button>
        <button className="data-button data-button-danger" type="button" disabled={busy || profileBusy} onClick={() => {
          setStatus(undefined)
          setError(undefined)
          setPending({ kind: 'delete' })
        }}>
          <Trash2 size={17} aria-hidden="true" /> Удалить данные
        </button>
      </div>
      <input ref={input} className="hidden" type="file" accept=".json,application/json"
        aria-label="Файл резервной копии" onChange={(event) => void selectFile(event)} />
      <div className="data-actions data-storage-actions">
        {hasRecovery && (
          <button className="data-recovery" type="button" disabled={busy} onClick={() => void exportData(true)}>
            <History size={17} aria-hidden="true" /> Скачать копию перед импортом
          </button>
        )}
        {typeof navigator.storage?.persist === 'function' && !persistent && <button className="data-recovery" type="button"
          disabled={requestingStorage} onClick={() => void requestPersistentStorage()}>Запросить постоянное хранение</button>}
      </div>
      {persistent && <p className="data-description">Браузер разрешил постоянное хранение.</p>}
      {storageNotice && !persistent && <p className="data-feedback" role="status">{storageNotice}</p>}
      {status && <p className="data-feedback" role="status">{status}</p>}
      {error && !pending && <p className="storage-error" role="alert">{error}</p>}

      <ConfirmDialog open={pending !== undefined} busy={busy || profileBusy} danger={deleting} error={error}
        title={deleting ? 'Удалить все данные?' : 'Заменить данные?'}
        confirmLabel={deleting ? 'Удалить всё' : 'Заменить данные'}
        onCancel={cancelChange} onConfirm={() => void applyChange()}>
        <p className={deleting ? 'confirm-copy-long' : undefined}>{deleting
          ? 'Локальные настройки, включая питание, профиль, циклы, упражнения, шаблоны, тренировки, прогрессия и копия перед импортом будут удалены. Оформление вернётся к системному.'
          : 'Текущие записи будут заменены. Их копия останется в приложении.'}</p>
        {pending?.kind === 'import' && !!pending.backup.data.periods?.length && <p>В файле есть данные о менструальном цикле.</p>}
        {profileDirty && <p>Несохранённые изменения профиля будут потеряны.</p>}
      </ConfirmDialog>
    </section>
  )
}
