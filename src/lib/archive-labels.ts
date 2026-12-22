/**
 * Подписи и фильтры полей архивных снимков — общие для карточки архива
 * (components/platform/archive.tsx) и ZIP-пакета записи (api/archive/[id]/package):
 * один источник, чтобы «Сведения.txt» в архиве говорил теми же словами, что и UI.
 */

/** подписи полей карточек записей (снимки) — ключи из БД */
export const ARCHIVE_FIELD_LABELS: Record<string, string> = {
  number: 'Номер',
  fromPoint: 'Погрузка',
  toPoint: 'Выгрузка',
  cargo: 'Груз',
  tonnage: 'Тоннаж',
  truckType: 'Тип ТС',
  mode: 'Вид',
  startRate: 'Стартовая ставка',
  bestRate: 'Лучшая ставка',
  status: 'Статус',
  loadDate: 'Дата погрузки',
  loadWindow: 'Окно погрузки',
  comment: 'Комментарий',
  verifyComment: 'Комментарий сверки',
  createdBy: 'Создатель',
  fullName: 'ФИО',
  birthDate: 'Дата рождения',
  passport: 'Паспорт',
  phone: 'Телефон',
  birthPlace: 'Место рождения',
  address: 'Адрес',
  citizenship: 'Гражданство',
  passportIssuedBy: 'Кем выдан паспорт',
  passportIssuedDate: 'Дата выдачи',
  position: 'Должность',
  verifyStatus: 'Нейропроверка',
  brand: 'Марка',
  plate: 'Госномер',
  vin: 'VIN',
  sts: 'СТС',
  techTill: 'Техосмотр до',
  owner: 'Собственник',
  color: 'Цвет',
  type: 'Тип',
  name: 'Название',
  inn: 'ИНН',
  kpp: 'КПП',
  contractNo: 'Договор',
  contractDate: 'Дата договора',
  access: 'Доступ к площадке',
  category: 'Категория',
  dangerous: 'Опасный груз',
  role: 'Роль',
  fileName: 'Файл',
  quality: 'Качество фото',
  engine: 'Движок',
  uploadedByName: 'Загрузил',
  label: 'Слот',
  requestNumber: 'Заявка',
}

/** поля, которые не показываем в карточке (служебные/технические) */
export const ARCHIVE_SKIP_FIELDS = new Set([
  'id', 'carrierId', 'cargoTypeId', 'winnerId', 'driverId', 'truckId', 'trailerId', 'executorRole',
  'transportOwnership', 'passPackage', 'etrnStatus', 'createdAt', 'updatedAt', 'quarantineReason',
  'quarantinedAt', 'quarantinedBy', 'statusBeforeQuarantine', 'deadline', 'ownershipType',
  'ownerName', 'leaseContract', 'dataUri', 'fields', 'confidence', 'rows', 'issues', 'message',
  'checkedAt', 'checkedBy', 'source', 'verifiedAt', 'sizeBytes', 'uploadedBy', 'refId', 'kind',
  'diadocBoxId', 'requestId', 'statusComment', 'licenseUntil',
])
